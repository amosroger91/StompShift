"""Find NAM captures for a real amp: on the pedal already, in local folders, or on TONE3000.

TONE3000 (https://www.tone3000.com/api, API v1) needs the user's own key: create one in TONE3000 account
settings and set TONE3000_API_KEY (secret key "t3k_cs_…") in the environment or in config.json. The API terms
apply: respect rate limits, download only what the user picks, never bulk-download or redistribute, keep
creator attribution and license. This module downloads one model only when `download()` is called for a
candidate the user selected.
"""
from __future__ import annotations

import json
import os
import re
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from .helix_map import AmpInfo
from .translate import Capture

API = "https://www.tone3000.com/api/v1"
UA = "stompshift/0.1 (local preset converter)"
SUPPORTED_ARCH = ("WaveNet", "SlimmableContainer")   # what open_stomp.nam can run (no LSTM/ConvNet yet)


@dataclass
class Candidate:
    name: str
    source: str                   # "pedal slot" | "local file" | "TONE3000"
    score: float
    path: Optional[str] = None
    pedal_slot: Optional[int] = None
    tone_id: Optional[int] = None
    model_id: Optional[int] = None
    url: Optional[str] = None
    creator: Optional[str] = None
    license: Optional[str] = None
    detail: str = ""
    reasons: list[str] = field(default_factory=list)
    gain: Optional[dict] = None       # gain estimate (gain.GainEstimate.to_dict())

    def to_capture(self, upload_slot: Optional[int] = None) -> Capture:
        return Capture(name=self.name, source=self.source, path=self.path, url=self.url,
                       pedal_slot=self.pedal_slot if self.pedal_slot is not None else upload_slot,
                       license=self.license, creator=self.creator, tone_id=self.tone_id)

    def to_dict(self) -> dict:
        return dict(self.__dict__)


# ------------------------------------------------------------------------------------------- scoring
ROMAN = {"1": "i", "2": "ii", "3": "iii", "4": "iv", "5": "v", "6": "vi"}
# Words that name a maker, or are common to many amps: they support a match but never make one alone.
BRANDS = {"vox", "fender", "marshall", "mesa", "boogie", "gibson", "peavey", "orange", "bogner", "ampeg", "aguilar",
          "roland", "dr", "z", "drz", "paul", "reed", "smith", "prs", "sunn", "victoria", "supro", "silvertone", "engl",
          "diezel", "revv", "friedman", "soldano", "matchless", "grammatico", "hiwatt", "park", "evh", "trainwreck",
          "gallien", "krueger", "gk", "pearce", "acoustic", "divided", "ben", "adrian", "circuits", "dumble"}
GENERIC = {"reverb", "tweed", "bass", "amp", "head", "combo", "custom", "classic", "special", "reissue", "ri", "super",
           "twin", "deluxe", "top", "boost", "preamp", "amplifier", "the", "a", "of", "by", "and", "with", "style",
           "original", "line", "plus"}
CHANNEL = {"normal", "nrm", "bright", "brt", "brilliant", "ch", "channel", "jumped", "jump", "lead", "clean", "rhythm",
           "drive", "overdrive", "crunch", "red", "blue", "purple", "mega", "i", "ii"}


def _tokens(s: str) -> list[str]:
    """Lower-case word tokens in order, with Mesa-style marks spelled one way ("MKIV", "Mk 4", "Mark 4" and
    "Mark IV" all give "mark", "iv")."""
    raw = [t for t in re.split(r"[^a-z0-9]+", s.lower().replace("ü", "u")) if t]
    out: list[str] = []
    for t in raw:
        m = re.fullmatch(r"(mk|mark)(i{1,3}|iv|vi?|[1-6])", t)
        if m:
            out += ["mark", ROMAN.get(m.group(2), m.group(2))]
        elif t == "mk":
            out.append("mark")
        elif out and out[-1] == "mark" and t in ROMAN:
            out.append(ROMAN[t])
        else:
            out.append(t)
    return out


def _grams(toks: list[str]) -> set[str]:
    """Tokens plus adjacent pairs and triples written together, so "JRT 9/15" meets "JRT915", "Lone Star"
    meets "Lonestar" and "B-15" meets "B15"."""
    g = set(toks)
    for n in (2, 3):
        g |= {"".join(toks[i:i + n]) for i in range(len(toks) - n + 1)}
    return g


def _has_digit(t: str) -> bool:
    return bool(re.search(r"\d", t))


def _is_id(t: str) -> bool:
    """A model id: letters with digits ("ac30", "jcm800", "5f6") or a Mesa mark ("iv")."""
    return (_has_digit(t) and bool(re.search(r"[a-z]", t))) or t in ("iii", "iv", "v", "vi")


def model_terms(info: AmpInfo) -> tuple[set[str], set[str]]:
    """(model terms, brand terms) of the real amp. Bracketed text (channel names) is left out. Single model words
    count, and so do neighbouring words written together ("deluxereverb", "lonestar", "jrt915", "b15"), but
    brand and generic words only count inside those. Empty for Line 6 original designs: they are not based on
    a real amp, so no capture can match one (the search query is only a suggestion)."""
    if info.real.startswith("Line 6 original"):
        return set(), set()
    terms: set[str] = set()
    brands: set[str] = set()
    for src in (info.real, info.query):
        seq = [t for t in _tokens(re.sub(r"\([^)]*\)", " ", src)) if t not in CHANNEL]
        brands |= {t for t in seq if t in BRANDS}
        seq = [t for t in seq if t not in BRANDS]
        terms |= {t for t in seq if t not in GENERIC and (len(t) > 1 or _has_digit(t))}
        terms |= _grams(seq) - set(seq)
    return terms, brands


_ALL_TERMS: Optional[dict[str, set[str]]] = None


def _all_terms() -> dict[str, set[str]]:
    global _ALL_TERMS
    if _ALL_TERMS is None:
        from .helix_map import AMPS
        _ALL_TERMS = {}
        for a in AMPS.values():
            _ALL_TERMS.setdefault(a.real, model_terms(a)[0])
    return _ALL_TERMS


def _stems(info: AmpInfo) -> set[str]:
    """Letter part of this amp's model ids when no other amp shares it: "gsg" for GSG100, "jcm" for JCM800
    (not "jtm": JTM45 and JTM50 are different amps, nor "svt": SVT and SVT-4 Pro)."""
    own = model_terms(info)[0]
    out = set()
    for w in own:
        m = re.match(r"([a-z]{3,})\d", w)
        if not m:
            continue
        st = m.group(1)
        if not any(t.startswith(st) and t not in own for real, ts in _all_terms().items() if real != info.real for t in ts):
            out.add(st)
    return out


def _is_year(t: str) -> bool:
    return bool(re.fullmatch(r"(19|20)\d\d|[5-7]\d", t))


def _other_terms(info: AmpInfo) -> set[str]:
    """Model words of every other real amp in the map (for "this name is a different amp")."""
    own = model_terms(info)[0]
    return {t for real, ts in _all_terms().items() if real != info.real for t in ts
            if not t.isdigit() and len(t) >= 4} - own


def model_tokens(info: AmpInfo) -> set[str]:
    return model_terms(info)[0]


def score_name(name: str, info: AmpInfo) -> tuple[float, list[str]]:
    toks = _tokens(name)
    nt = set(toks)
    grams = _grams(toks)
    want, brands = model_terms(info)
    want = want | _stems(info)
    reasons: list[str] = []

    def hit(w: str) -> bool:
        return w in grams or (_is_id(w) and any(t.startswith(w) for t in nt))      # "ac15" in "ac15ch"

    hits = {w for w in want if hit(w)}
    strong = {w for w in hits if not w.isdigit()}
    numeric = hits - strong
    bhits = brands & nt
    score = 0.0
    if strong:   # the first model word identifies the amp; more only confirm it
        score += 10 + 4 * (len(strong) - 1)
    score += 3 * len(numeric) + 3 * len(bhits)
    other = {t for t in _other_terms(info) & grams if not any(t in h or h in t for h in hits)}
    if strong or (numeric and bhits):
        reasons.append(f"matches {', '.join(sorted(strong | numeric | bhits))}")
    if other:   # the name also names a different amp ("Silverface Bassman" is not a tweed Bassman)
        score -= 6
        reasons.append(f"also names another amp ({', '.join(sorted(other))})")
    # model ids are the strongest signal (ac15 vs ac30, jcm800, mark iv vs mark v)
    ids = {w for w in want if _is_id(w)}
    if ids and not ids & hits:
        num = any(_is_id(t) or (t.isdigit() and not _is_year(t)) for t in nt)
        score -= 8 if num else 3
        reasons.append("different model number" if num else "no model number in the name")
    cleanish = bool(nt & {"clean", "cln", "crystal", "normal", "edge", "eob"})
    dirty = bool(nt & {"crunch", "drive", "lead", "hi", "high", "gain", "dist", "od", "boost"})
    if info.clean and cleanish:
        score += 4
        reasons.append("clean/edge-of-breakup capture for a clean platform")
    if info.clean and dirty and not cleanish:
        score -= 2
    if not info.clean and dirty:
        score += 3
    return score, reasons


# ------------------------------------------------------------------------------------------- sources
def from_pedal(user_amps: list[Optional[str]], info: AmpInfo) -> list[Candidate]:
    out = []
    for i, n in enumerate(user_amps):
        if not n or n.upper().startswith("USER AMP"):
            continue
        s, r = score_name(n, info)
        if s > 0:
            out.append(Candidate(n, "pedal slot", s + 5, pedal_slot=i, reasons=r + ["already on the pedal: no upload"],
                                 detail=f"USER AMP {i + 1:02}"))
    return out


def from_folders(folders: list[Path], info: AmpInfo) -> list[Candidate]:
    out = []
    seen = set()
    for folder in folders:
        if not folder.exists():
            continue
        for f in folder.rglob("*.nam"):
            if f.resolve() in seen:
                continue
            seen.add(f.resolve())
            meta = {}
            try:
                meta = json.loads(f.read_text(encoding="utf-8")).get("metadata") or {}
            except Exception:  # noqa: BLE001
                pass
            label = " ".join(str(meta.get(k) or "") for k in ("name", "gear_make", "gear_model", "tone_type")) or f.stem
            s, r = score_name(f.stem + " " + label, info)
            if s > 0:
                out.append(Candidate(meta.get("name") or f.stem, "local file", s, path=str(f), reasons=r,
                                     creator=meta.get("modeled_by"), detail=str(f)))
    return out


def _key(config: Optional[dict] = None) -> Optional[str]:
    return os.environ.get("TONE3000_API_KEY") or (config or {}).get("tone3000_api_key")


def _get(path: str, key: str, **params) -> dict:
    q = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
    req = urllib.request.Request(f"{API}{path}?{q}", headers={"Authorization": f"Bearer {key}", "User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode())


def from_tone3000(info: AmpInfo, config: Optional[dict] = None, page_size: int = 10) -> tuple[list[Candidate], str]:
    """Search TONE3000 for NAM captures of the real amp. Returns (candidates, status message)."""
    key = _key(config)
    if not key:
        return [], ("TONE3000 search skipped: no API key. Create one at tone3000.com (account settings) and set "
                    "TONE3000_API_KEY, or pick a local/pedal capture.")
    try:
        res = _get("/tones/search", key, query=info.query, gears="amp_amp-cab", format="nam",
                   page_size=min(page_size, 25), sort="best-match")
    except Exception as e:  # noqa: BLE001
        return [], f"TONE3000 search failed: {e}"
    out = []
    for t in res.get("data", []):
        title = t.get("title") or ""
        s, r = score_name(title + " " + " ".join(m.get("name", "") if isinstance(m, dict) else str(m)
                                                  for m in (t.get("makes") or [])), info)
        user = (t.get("user") or {}).get("username") if isinstance(t.get("user"), dict) else None
        out.append(Candidate(title, "TONE3000", s + min(3.0, (t.get("downloads_count") or 0) / 2000),
                             tone_id=t.get("id"), url=t.get("url"), creator=user, license=t.get("license"),
                             reasons=r + [f"{t.get('downloads_count', 0)} downloads"],
                             detail=f"{t.get('models_count', '?')} models, gear {t.get('gear')}"))
    return out, f"TONE3000: {len(out)} tones for '{info.query}'"


def tone3000_models(tone_id: int, config: Optional[dict] = None) -> list[dict]:
    key = _key(config)
    if not key:
        raise RuntimeError("no TONE3000 API key")
    return _get("/models", key, tone_id=tone_id, page_size=100).get("data", [])


def download(model: dict, dest_dir: Path, config: Optional[dict] = None) -> Path:
    """Download one model file the user selected (needs the user's key)."""
    key = _key(config)
    if not key:
        raise RuntimeError("no TONE3000 API key")
    dest_dir.mkdir(parents=True, exist_ok=True)
    name = re.sub(r"[^\w\- .()]+", "_", model.get("name") or f"model-{model.get('id')}")
    out = dest_dir / (name if name.endswith(".nam") else name + ".nam")
    req = urllib.request.Request(model["model_url"], headers={"Authorization": f"Bearer {key}", "User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        out.write_bytes(r.read())
    return out


def apply_gain(c: list[Candidate], target) -> None:
    """Estimate each candidate's gain (measured for local files, from names otherwise) and add the
    gain-match bonus against the preset's target (gain.py; heuristic)."""
    from . import gain
    measured: dict[str, object] = {}
    for cd in c:                       # measure files first, so a pedal slot of the same name can reuse it
        if cd.path:
            try:
                measured[cd.path] = gain.measure_capture(cd.path)
            except Exception:  # noqa: BLE001
                pass
    by_name = {}
    for cd in c:
        if cd.path in measured:
            by_name.setdefault(cd.name.strip()[:31].lower(), measured[cd.path])
    for cd in c:
        est = measured.get(cd.path) if cd.path else None
        if est is None and cd.source == "pedal slot":
            est = by_name.get(cd.name.strip()[:31].lower())
            if est is not None:
                cd.reasons.append("gain measured on the local file of the same name")
        if est is None:
            est = gain.estimate_from_text(cd.name + " " + cd.detail)
        cd.gain = est.to_dict()
        bonus, why = gain.match_bonus(target, est)
        if why:
            cd.score += bonus
            cd.reasons.append(why)


def candidates(info: AmpInfo, user_amps: list[Optional[str]], folders: list[Path],
               config: Optional[dict] = None, online: bool = True, target=None) -> tuple[list[Candidate], list[str]]:
    msgs = []
    c = from_pedal(user_amps, info) + from_folders(folders, info)
    if online:
        t, m = from_tone3000(info, config)
        c += t
        msgs.append(m)
    apply_gain(c, target)
    c.sort(key=lambda x: -x.score)
    return c, msgs


def check_supported(path: str) -> tuple[bool, str]:
    from open_stomp import nam
    try:
        m = nam.Model.load(path)
    except Exception as e:  # noqa: BLE001
        return False, f"cannot load: {e}"
    if m.architecture not in SUPPORTED_ARCH:
        return False, f"architecture {m.architecture} not supported by the pedal converter (WaveNet only)"
    return True, f"{m.architecture} @ {m.sample_rate} Hz"
