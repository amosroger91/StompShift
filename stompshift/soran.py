"""SORAN Dual Stomp (Lite) target: catalogue lookups, unit conversions and the preset-record builder.

Model and parameter names/indices come from open_stomp.catalog (verified on hardware by open-stomp-lib).
Records are always built by patching a 110-byte record the pedal sent (never from scratch), as the
library's docs require: unknown bytes survive untouched.
"""
from __future__ import annotations

import bisect
import json
import math
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Optional

from open_stomp import Module, Preset

DATA = Path(__file__).parent / "data"

MODULES = {m.label: m for m in Module.EFFECTS}  # "OD/FX", "AMP", "CAB", "MOD", "DELAY", "REVERB", "GATE", "EQ"
DEFAULT_CHAIN = ["GATE", "OD/FX", "AMP", "CAB", "EQ", "MOD", "DELAY", "REVERB"]
USER_BASE = 30


@lru_cache(maxsize=1)
def tables() -> dict:
    return json.loads((DATA / "soran_tables.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def calibration() -> dict:
    p = DATA / "soran_calibration.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def model_index(module: str, name: str) -> int:
    """Index of a model by its exact catalogue name. Raises if the pedal has no such model."""
    models = MODULES[module].models
    if name not in models:
        raise KeyError(f"{module} has no model {name!r} (catalogue: {models})")
    return models.index(name)


def param_names(module: str, model: int) -> list[str]:
    return [d.name for d in MODULES[module].params(model)]


def param_slot(module: str, model: int, pname: str) -> int:
    for d in MODULES[module].params(model):
        if d.name == pname:
            return d.slot
    raise KeyError(f"{module} model {model} has no parameter {pname}")


def enum_choices(module: str, model: int, pname: str) -> list[str]:
    for d in MODULES[module].params(model):
        if d.name == pname:
            return list(d.choices or [])
    return []


def nearest_index(table: list[int], hz: float) -> int:
    """Raw value whose table entry is closest to hz in log frequency."""
    if hz <= table[0]:
        return 0
    if hz >= table[-1]:
        return len(table) - 1
    i = bisect.bisect_left(table, hz)
    lo, hi = table[i - 1], table[i]
    return i - 1 if abs(math.log(hz / lo)) <= abs(math.log(hi / hz)) else i


def low_cut_raw(hz: float) -> int:
    return nearest_index(tables()["cab_low_cut_hz"], hz)


def high_cut_raw(hz: float) -> int:
    return nearest_index(tables()["cab_high_cut_hz"], hz)


def delay_time_raw(ms: float) -> tuple[int, bool]:
    """(raw TIME, verified?) for a delay time in ms, from the calibration file.

    calibration["delay_time_ms"] is a list of [raw, ms] points measured on the pedal; until it exists the
    mapping falls back to calibration["delay_time_assumed_max_ms"] (linear 0..max), flagged unverified.
    """
    cal = calibration()
    pts = cal.get("delay_time_ms")
    if pts:
        pts = sorted(pts, key=lambda p: p[1])
        xs = [p[1] for p in pts]
        ys = [p[0] for p in pts]
        if ms <= xs[0]:
            return int(ys[0]), True
        if ms >= xs[-1]:
            return int(ys[-1]), True
        i = bisect.bisect_left(xs, ms)
        f = (ms - xs[i - 1]) / (xs[i] - xs[i - 1])
        return int(round(ys[i - 1] + f * (ys[i] - ys[i - 1]))), True
    mx = float(cal.get("delay_time_assumed_max_ms", 1000.0))
    return max(0, min(100, int(round(ms / mx * 100)))), False


def eq_db_raw(db: float) -> tuple[int, bool]:
    """Raw EQ slider for a gain in dB. 50 = centre (documented); the dB span per side is unverified."""
    span = float(calibration().get("eq_db_per_side", 12.0))
    return max(0, min(100, int(round(50 + db * 50.0 / span)))), bool(calibration().get("eq_db_verified", False))


def ascii_name(name: str, n: int = 16) -> str:
    out = "".join(c if " " <= c <= "~" else "?" for c in name)
    return out[:n].rstrip()


@dataclass
class ModuleSetting:
    module: str                         # "AMP"
    on: bool
    model: int
    params: dict[str, int] = field(default_factory=dict)   # by parameter name

    @property
    def model_name(self) -> str:
        return MODULES[self.module].model_name(self.model)

    def to_dict(self) -> dict:
        return {"module": self.module, "on": self.on, "model": self.model, "model_name": self.model_name,
                "params": self.params}


@dataclass
class SoranPatch:
    name: str
    modules: dict[str, ModuleSetting]
    chain: list[str]
    volume: int = 80

    def to_dict(self) -> dict:
        return {"name": self.name, "volume": self.volume, "chain": self.chain,
                "modules": {k: v.to_dict() for k, v in self.modules.items()}}

    @staticmethod
    def from_dict(d: dict) -> "SoranPatch":
        mods = {k: ModuleSetting(v["module"], v["on"], v["model"], dict(v["params"])) for k, v in d["modules"].items()}
        return SoranPatch(d["name"], mods, list(d["chain"]), int(d.get("volume", 80)))


def validate(patch: SoranPatch) -> list[str]:
    """Check a patch against the pedal's catalogue. Returns a list of problems (empty = valid)."""
    errs = []
    if sorted(patch.chain) != sorted(DEFAULT_CHAIN):
        errs.append(f"chain must contain each of the 8 modules once: {patch.chain}")
    if not 0 <= patch.volume <= 100:
        errs.append(f"volume {patch.volume} out of 0-100")
    for label, ms in patch.modules.items():
        if label not in MODULES:
            errs.append(f"unknown module {label}")
            continue
        n = len(MODULES[label].models)
        if not 0 <= ms.model < n:
            errs.append(f"{label} model {ms.model} out of range 0-{n - 1}")
            continue
        names = param_names(label, ms.model)
        for p, v in ms.params.items():
            if p not in names:
                errs.append(f"{label} {ms.model_name} has no parameter {p} (has {names})")
            ch = enum_choices(label, ms.model, p)
            hi = len(ch) - 1 if ch else 100
            if not (isinstance(v, int) and 0 <= v <= hi):
                errs.append(f"{label} {p}={v!r} out of range 0-{hi}")
    return errs


def build_record(patch: SoranPatch, base_raw: bytes, index: int) -> Preset:
    """Patch `patch` over a record the pedal sent. Modules not in the patch are switched off (settings kept)."""
    errs = validate(patch)
    if errs:
        raise ValueError("invalid patch: " + "; ".join(errs))
    p = Preset.from_raw(bytes(base_raw))
    for label, ms in patch.modules.items():
        m = MODULES[label]
        cur = list(p.module(m).params)
        for pname, v in ms.params.items():
            cur[param_slot(label, ms.model, pname)] = int(v)
        p.set_module(m, on=ms.on, model=ms.model, params=cur)
    for label, m in MODULES.items():
        if label not in patch.modules:          # not used by the source preset: switch it off, keep its settings
            p.set_module(m, on=False)
    p.chain = [MODULES[c] for c in patch.chain]
    p.volume = int(patch.volume)
    p.name = ascii_name(patch.name)
    p.index = index
    return p


def describe_record(p: Preset) -> list[str]:
    out = [f"{p.name!r} vol {p.volume} chain {' > '.join(c.label for c in p.chain)}"]
    for m in Module.EFFECTS:
        ms = p.module(m)
        ps = ", ".join(f"{d.name}={d.format(ms.params[d.slot])}" for d in m.params(ms.model))
        out.append(f"  {m.label:6} {'ON ' if ms.on else 'off'} {m.model_name(ms.model):16} {ps}")
    return out
