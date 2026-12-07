"""Gain matching: how driven the Helix tone is, and how driven a NAM capture is, on one 0..1 scale.

Heuristic by design (labelled as such in every report):

* **Target** (from the .hlx): the amp model's voicing range (where it sits from Drive 0 to Drive 10),
  interpolated at the Drive knob, plus enabled drive pedals in front of the amp, nudged by channel and
  snapshot names. Helix amps are modelled from the real circuits, so "Drive 3 on an AC15" really is
  edge-of-breakup territory while "Drive 3 on a Rectifier" is not.
* **Capture** (from the .nam): sine tones through the model at three input levels (≈ soft, medium,
  hard picking on a DI), total harmonic distortion per level, mapped onto the same scale. The
  capture's own `tone_type` metadata (TONE3000 / NAM trainer) is used as a second opinion.
* **Names** only (TONE3000 search results before download, pedal slot names): words like
  clean / crystal / edge / crunch / lead.

Classes: < 0.2 clean · < 0.42 edge of breakup · < 0.75 crunch · < 0.9 high gain · saturated.
THD anchors: 0.3 % → 0, 2 % → 0.25, 6 % → 0.4, 25 % → 0.62, 60 % → 0.85, 100 % → 1 (calibrated so far on two
captures of one amp only: a "breakup" Crystal Clean and a Crunch; treat as provisional).
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Optional

CLASSES = [(0.2, "clean"), (0.42, "edge of breakup"), (0.75, "crunch"), (0.9, "high gain"), (9.0, "saturated")]
THD_POINTS = [(0.003, 0.0), (0.02, 0.25), (0.06, 0.4), (0.25, 0.62), (0.6, 0.85), (1.0, 1.0)]
LEVELS = [0.05, 0.15, 0.4]          # sine peak amplitude (≈ −26, −16.5, −8 dBFS)
LEVEL_WEIGHTS = [0.25, 0.5, 0.25]
SR = 48000
F0 = 220.0                          # 44 whole cycles in 0.2 s
N_SETTLE, N_MEAS = 4800, 9600

# Voicing ranges (gain at Drive 0, gain at Drive 10) by real-amp family, matched in order on the
# AmpInfo.real text. Same table drives the JS port (exported to data/helix_map.json).
VOICING: list[tuple[str, tuple[float, float]]] = [
    # channel first: a clean channel is clean whatever the amp; Line 6 original high-gain designs
    ("Clean)", (0.02, 0.45)), ("(Overdrive", (0.6, 1.0)), ("5150III (Red", (0.7, 1.0)), ("original (high gain", (0.6, 1.0)),
    ("original (doom", (0.6, 1.0)),
    # bass amps
    ("SVT", (0.05, 0.5)), ("B-15", (0.0, 0.4)), ("Bass 400", (0.1, 0.65)), ("Carbine", (0.02, 0.45)),
    ("Aguilar", (0.02, 0.45)), ("Gallien", (0.0, 0.35)), ("Pearce", (0.15, 0.7)), ("Coliseum", (0.1, 0.65)),
    ("Acoustic 360", (0.02, 0.45)), ("Silver Panel", (0.02, 0.45)), ("Silverface", (0.02, 0.45)), ("Orange bass", (0.15, 0.7)),
    # modern high gain before the brand-wide families (Rectifier before Mesa, 5150 before Peavey)
    ("Rectifier", (0.6, 1.0)), ("5150", (0.6, 1.0)), ("Uberschall", (0.6, 1.0)), ("ENGL", (0.6, 1.0)),
    ("Diezel", (0.6, 1.0)), ("Revv", (0.6, 1.0)), ("Invective", (0.6, 1.0)),
    ("Twin", (0.0, 0.35)), ("Jazz Chorus", (0.0, 0.2)), ("Roland", (0.0, 0.2)), ("Super Reverb", (0.02, 0.45)),
    ("Deluxe Reverb", (0.05, 0.55)), ("Princeton", (0.05, 0.55)), ("Silvertone", (0.05, 0.6)),
    ("Champ", (0.15, 0.7)), ("Tweed Deluxe", (0.15, 0.7)), ("5C3", (0.15, 0.7)), ("Bassman", (0.1, 0.65)),
    ("Grammatico", (0.08, 0.6)), ("Victoria", (0.12, 0.65)), ("Supro", (0.15, 0.7)), ("Gibson", (0.1, 0.6)),
    ("AC15", (0.1, 0.6)), ("AC30", (0.1, 0.6)), ("Matchless", (0.1, 0.6)), ("Divided", (0.08, 0.55)),
    ("Route 66", (0.08, 0.55)), ("Two-Rock", (0.03, 0.45)), ("Dumble", (0.05, 0.7)), ("Hiwatt", (0.05, 0.55)),
    ("Bogner Shiva", (0.1, 0.65)),
    ("Plexi", (0.2, 0.7)), ("JTM", (0.2, 0.7)), ("Super Lead", (0.2, 0.7)), ("Bluesbreaker", (0.15, 0.65)),
    ("Orange", (0.25, 0.75)), ("Park", (0.25, 0.75)), ("JCM800", (0.35, 0.85)), ("JCM", (0.35, 0.85)),
    ("Friedman", (0.45, 0.92)), ("Soldano", (0.45, 0.95)), ("Mesa", (0.4, 0.95)), ("Rectifier", (0.55, 1.0)),
    ("ENGL", (0.5, 0.97)), ("Diezel", (0.5, 0.97)), ("Peavey", (0.5, 0.97)), ("5150", (0.5, 0.97)),
    ("Bogner Uberschall", (0.55, 1.0)), ("Revv", (0.5, 0.97)), ("Fryette", (0.5, 0.97)), ("Placater", (0.4, 0.95)),
    ("Badonk", (0.55, 1.0)), ("Cartographer", (0.35, 0.85)),
]
CLEAN_DEFAULT = (0.05, 0.55)
DIRTY_DEFAULT = (0.35, 0.9)

# Pedal boost into the amp: by Helix model-name keyword, (fixed add, add per unit of the pedal's drive).
DRIVE_PUSH: list[tuple[str, tuple[float, float]]] = [
    ("Fuzz", (0.3, 0.15)), ("Muff", (0.3, 0.15)), ("Triangle", (0.3, 0.15)), ("Arbitrator", (0.3, 0.15)),
    ("Vermin", (0.25, 0.15)), ("Classic Dist", (0.25, 0.15)), ("Dist", (0.25, 0.15)),
    ("Boost", (0.06, 0.08)), ("Kinky", (0.06, 0.08)), ("Vital", (0.06, 0.08)), ("Comp", (0.0, 0.0)),
]
DRIVE_PUSH_DEFAULT = (0.1, 0.12)    # overdrives (Scream 808, Minotaur, Teemah …)

NAME_HINTS: list[tuple[tuple[str, ...], float]] = [
    (("hi", "high", "higain", "hi_gain", "metal", "djent", "saturated", "modern", "brutal"), 0.85),
    (("lead", "solo", "dist", "distortion", "fuzz"), 0.78),
    (("crunch", "crunchy", "drive", "driven", "od", "overdrive", "pushed", "dirty", "rock", "boost", "boosted"), 0.58),
    (("edge", "eob", "breakup", "break", "grit", "gritty"), 0.32),
    (("clean", "cln", "crystal", "pristine", "sparkle", "jazz", "glassy"), 0.12),
]
TONE_TYPE = {"clean": 0.12, "breakup": 0.32, "edge": 0.32, "crunch": 0.58, "overdrive": 0.6, "drive": 0.6,
             "hi_gain": 0.85, "high_gain": 0.85, "fuzz": 0.9, "distortion": 0.8, "lead": 0.78}


def gain_class(g: float) -> str:
    for hi, name in CLASSES:
        if g < hi:
            return name
    return CLASSES[-1][1]


def thd_to_gain(thd: float) -> float:
    if thd <= THD_POINTS[0][0]:
        return 0.0
    for (x0, y0), (x1, y1) in zip(THD_POINTS, THD_POINTS[1:]):
        if thd <= x1:
            f = (math.log(thd) - math.log(x0)) / (math.log(x1) - math.log(x0))
            return y0 + f * (y1 - y0)
    return 1.0


def voicing(real: str, clean: bool) -> tuple[float, float]:
    low = real.lower().replace("ü", "u")
    for kw, rng in VOICING:
        if kw.lower() in low:
            return rng
    return CLEAN_DEFAULT if clean else DIRTY_DEFAULT


def _tokens(s: str) -> list[str]:
    return [t for t in re.split(r"[^a-z0-9_]+", (s or "").lower()) if t]


def name_hint(text: str) -> Optional[tuple[float, str]]:
    toks = set(_tokens(text))
    for words, g in NAME_HINTS:
        hit = toks & set(words)
        if hit:
            return g, sorted(hit)[0]
    return None


@dataclass
class GainEstimate:
    value: float
    label: str
    source: str                         # "hlx" | "measured" | "metadata" | "name" | "unknown"
    reasons: list[str] = field(default_factory=list)
    detail: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {"value": round(self.value, 3), "class": self.label, "source": self.source,
                "reasons": self.reasons, "detail": self.detail}


def _mk(value: float, source: str, reasons: list[str], detail: Optional[dict] = None) -> GainEstimate:
    v = max(0.0, min(1.0, value))
    return GainEstimate(v, gain_class(v), source, reasons, detail or {})


# ------------------------------------------------------------------------------------------- target
def target_gain(preset, amp_block, amp_info, snapshot_name: Optional[str] = None) -> Optional[GainEstimate]:
    """Estimate how driven the Helix tone is (preset already has the snapshot applied)."""
    if amp_block is None or amp_info is None:
        return None
    lo, hi = voicing(amp_info.real, amp_info.clean)
    drive = None
    for pid in ("Drive", "Gain"):
        if pid in amp_block.params and not isinstance(amp_block.params[pid], bool):
            drive = amp_block.norm(pid)
            break
    d = 0.5 if drive is None else drive
    g = lo + d * (hi - lo)
    reasons = [f"{amp_info.real}: voicing range {lo:.2f}-{hi:.2f} on this scale; Drive "
               f"{'?' if drive is None else f'{drive * 10:.1f}'} -> {g:.2f}"]
    # master volume on non-master-volume amps adds power-amp breakup; on Helix 'Master' high = more drive
    if "Master" in amp_block.params and not isinstance(amp_block.params["Master"], bool):
        m = amp_block.norm("Master") or 0.0
        add = max(0.0, m - 0.5) * 0.12
        if add > 0.005:
            g += add
            reasons.append(f"Master {m * 10:.1f}: +{add:.2f} (power-amp breakup)")
    # enabled drives in front of the amp
    for b in preset.blocks:
        if b is amp_block or (b.dsp, b.position, b.path) > (amp_block.dsp, amp_block.position, amp_block.path):
            continue
        if not b.enabled or b.category not in ("Distortion",):
            continue
        base, per = next((v for kw, v in DRIVE_PUSH if kw.lower() in b.name.lower()), DRIVE_PUSH_DEFAULT)
        pd = None
        for pid in ("Gain", "Drive", "Fuzz", "Sustain", "Dist", "Boost"):
            if pid in b.params and not isinstance(b.params[pid], bool):
                pd = b.norm(pid)
                break
        add = base + per * (0.5 if pd is None else pd)
        if add > 0.005:
            g += add * (1.0 - min(g, 0.9) * 0.5)          # diminishing returns on an already-driven amp
            reasons.append(f"{b.name} on before the amp: +{add:.2f}")
    # snapshot naming ("CLEAN", "CRUNCH", "LEAD"); preset names are left out (they name songs and players)
    h = name_hint(snapshot_name or "")
    if h:
        hv, word = h
        nudge = max(-0.06, min(0.06, (hv - g) * 0.2))
        if abs(nudge) > 0.005:
            g += nudge
            reasons.append(f"snapshot name says '{word}': {nudge:+.2f}")
    return _mk(g, "hlx", reasons, {"voicing": [lo, hi], "drive": drive})


# ------------------------------------------------------------------------------------------ capture
def thd_of(y: list[float], f0: float = F0, sr: int = SR, harmonics: int = 10) -> float:
    n = len(y)
    mean = sum(y) / n
    amps = []
    for k in range(1, harmonics + 1):
        w = 2 * math.pi * f0 * k / sr
        c = s = 0.0
        for i, v in enumerate(y):
            c += (v - mean) * math.cos(w * i)
            s += (v - mean) * math.sin(w * i)
        amps.append(math.hypot(c, s))
    if amps[0] <= 1e-12:
        return 0.0
    return math.sqrt(sum(a * a for a in amps[1:])) / amps[0]


def sine(amp: float) -> list[float]:
    n = N_SETTLE + N_MEAS
    return [amp * math.sin(2 * math.pi * F0 * i / SR) for i in range(n)]


def gain_from_thds(thds: list[float]) -> float:
    return sum(w * thd_to_gain(t) for w, t in zip(LEVEL_WEIGHTS, thds))


def measure_capture(path: str) -> GainEstimate:
    """Run three sines through the NAM model (open_stomp.nam) and measure distortion."""
    import json as _json

    from open_stomp import nam
    m = nam.Model.load(path)
    thds = []
    for a in LEVELS:
        m.reset()
        y = list(m.process(sine(a)))[N_SETTLE:]
        thds.append(thd_of(y))
    g = gain_from_thds(thds)
    reasons = [f"THD {', '.join(f'{t * 100:.2g}%' for t in thds)} at sine peaks "
               f"{', '.join(f'{20 * math.log10(a):.0f}' for a in LEVELS)} dBFS"]
    try:
        meta = _json.loads(open(path, encoding="utf-8").read()).get("metadata") or {}
    except Exception:  # noqa: BLE001
        meta = {}
    tt = str(meta.get("tone_type") or "").lower()
    if tt in TONE_TYPE:
        reasons.append(f"file metadata tone_type '{tt}' (~{TONE_TYPE[tt]:.2f})")
    return _mk(g, "measured", reasons, {"thd": thds, "levels": LEVELS, "tone_type": tt or None})


def estimate_from_text(name: str, tone_type: Optional[str] = None) -> GainEstimate:
    tt = (tone_type or "").lower()
    if tt in TONE_TYPE:
        return _mk(TONE_TYPE[tt], "metadata", [f"tone_type '{tt}'"])
    h = name_hint(name)
    if h:
        return _mk(h[0], "name", [f"name says '{h[1]}'"])
    return GainEstimate(float("nan"), "unknown", "unknown", ["no gain information until measured"])


def match_bonus(target: Optional[GainEstimate], cap: Optional[GainEstimate]) -> tuple[float, str]:
    """Score bonus for how close a capture's gain is to the target (max +8, min −6)."""
    if target is None or cap is None or math.isnan(cap.value):
        return 0.0, ""
    d = abs(target.value - cap.value)
    trust = 1.0 if cap.source == "measured" else 0.6
    bonus = trust * (8.0 - 28.0 * d) if d < 0.5 else -6.0 * trust
    bonus = max(-6.0, bonus)
    return bonus, (f"gain {cap.label} ({cap.value:.2f}, {cap.source}) vs target {target.label} "
                   f"({target.value:.2f}): {bonus:+.1f}")
