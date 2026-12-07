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
def _tokens(s: str) -> set[str]:
    return {t for t in re.split(r"[^a-z0-9]+", s.lower()) if t}


def model_tokens(info: AmpInfo) -> set[str]:
    """Distinctive tokens of the real amp (e.g. {'vox', 'ac15'})."""
    toks = _tokens(info.real) | _tokens(info.query)
    return toks - {"the", "a", "of", "normal", "bright", "ch", "jumped", "lead", "clean", "rhythm", "amp", "original",
                   "line", "6", "style"}


def score_name(name: str, info: AmpInfo) -> tuple[float, list[str]]:
    nt = _tokens(name)
    want = model_tokens(info)
    # a wanted token also matches a name token that starts with it ("ac15" in "ac15ch", "jcm800" in "jcm800s")
    hits = {w for w in want if any(t == w or (re.search(r"\d", w) and t.startswith(w)) for t in nt)}
    reasons = []
    score = 0.0
    if hits:
        score += 10 * len(hits)
        reasons.append(f"matches {', '.join(sorted(hits))}")
    # numbers in the model name are the strongest signal (ac15 vs ac30, 800, 45 …)
    nums = {t for t in want if re.search(r"\d", t)}
    if nums and not (nums & hits):
        score -= 8
        reasons.append("different model number")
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
