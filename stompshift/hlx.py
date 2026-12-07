"""Parse Line 6 Helix / HX Stomp / HX Effects `.hlx` presets into an ordered signal chain.

Model names, categories, parameter ranges and units come from helix-viewer's database (MIT, built from
HX Edit's own model definitions), shipped as data/helix_models.json.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

DATA = Path(__file__).parent / "data"

DEVICES = {
    2162689: "Helix Floor", 2162690: "Helix LT", 2162692: "Helix Rack", 2162693: "Helix Native",
    2162694: "HX Stomp", 2162699: "HX Stomp XL", 2162944: "HX Effects", 2162945: "POD Go",
}

SYNC_NOTES = ["1/1", "1/2 Dotted", "1/2", "1/2 Triplet", "1/4 Dotted", "1/4", "1/4 Triplet", "1/8 Dotted",
              "1/8", "1/8 Triplet", "1/16 Dotted", "1/16", "1/16 Triplet", "1/32 Dotted", "1/32",
              "1/32 Triplet", "1/64 Dotted", "1/64", "1/64 Triplet"]


def note_beats(note: str) -> float:
    """Length of a sync note in quarter-note beats ("1/8 Dotted" -> 0.75)."""
    m = re.match(r"1/(\d+)( Dotted| Triplet)?", note)
    if not m:
        raise ValueError(note)
    beats = 4.0 / int(m.group(1))
    if m.group(2) == " Dotted":
        beats *= 1.5
    elif m.group(2) == " Triplet":
        beats *= 2.0 / 3.0
    return beats


@lru_cache(maxsize=1)
def model_db() -> dict:
    return json.loads((DATA / "helix_models.json").read_text(encoding="utf-8"))


@dataclass
class ParamSpec:
    id: str
    label: str
    control: str
    min: Any
    max: Any
    default: Any


def model_info(model_id: str) -> Optional[dict]:
    return model_db()["models"].get(model_id)


def param_specs(model_id: str) -> dict[str, ParamSpec]:
    m = model_info(model_id)
    if not m:
        return {}
    return {p[0]: ParamSpec(p[0], p[1] or p[0], p[2], p[3], p[4], p[5]) for p in m.get("p", [])}


@dataclass
class Block:
    dsp: int
    key: str                 # "block3", "cab0" …
    model: str               # "HD2_AmpEssexA15"
    name: str                # display name from the model DB ("Essex A15")
    category: str            # Amp, Preamp, Cab, IR, Distortion, Dynamics, Modulation, Delay, Reverb, EQ, …
    position: int
    path: int                # 0 = path A, 1 = path B (parallel)
    enabled: bool
    params: dict[str, Any]
    cab: Optional["Block"] = None   # an amp's attached cab
    stereo: bool = False
    trails: Optional[bool] = None
    known: bool = True       # model found in the database

    def norm(self, pid: str) -> Optional[float]:
        """Parameter value as 0..1 of its Helix range (None if absent/non-numeric)."""
        spec = param_specs(self.model).get(pid)
        v = self.params.get(pid)
        if spec is None or v is None or isinstance(v, bool):
            return None
        lo, hi = spec.min, spec.max
        if not isinstance(lo, (int, float)) or not isinstance(hi, (int, float)) or hi == lo:
            return None
        return max(0.0, min(1.0, (float(v) - lo) / (hi - lo)))

    def display(self, pid: str) -> str:
        spec = param_specs(self.model).get(pid)
        v = self.params.get(pid)
        if spec is None:
            return repr(v)
        if spec.control == "percent":
            return f"{float(v) * 100:.0f}%"
        if spec.control == "generic_knob":
            return f"{float(v) * 10:.1f}"
        if spec.control.startswith("volume"):
            return f"{float(v):+.1f} dB"
        if spec.control == "sync_note" and isinstance(v, int) and 1 <= v <= len(SYNC_NOTES):
            return SYNC_NOTES[v - 1]
        if spec.control.startswith("time_ms") or spec.control.startswith("time_sec"):
            return f"{float(v) * 1000:.0f} ms" if "ms" in spec.control else f"{float(v):.1f} s"
        if "cut" in spec.control or spec.control.startswith("frequency"):
            return f"{float(v):.0f} Hz"
        return repr(v)

    @property
    def label(self) -> str:
        return f"{self.name} [{self.category}]"


@dataclass
class Snapshot:
    index: int
    name: str
    tempo: Optional[float]
    enabled: dict[tuple[int, str], bool]                 # (dsp, block key) -> on
    values: dict[tuple[int, str, str], Any]              # (dsp, block key, param) -> value


@dataclass
class HelixPreset:
    name: str
    author: Optional[str]
    device: str
    device_id: Optional[int]
    firmware: Optional[str]
    tempo: Optional[float]
    blocks: list[Block]                                  # signal order (dsp0 then dsp1, by position)
    snapshots: list[Snapshot]
    parallel: bool = False
    input_gate: Optional[dict] = None
    warnings: list[str] = field(default_factory=list)
    source_path: Optional[str] = None

    def with_snapshot(self, idx: Optional[int]) -> "HelixPreset":
        """A copy with one snapshot's block states and controller values applied."""
        if idx is None:
            return self
        snap = next((s for s in self.snapshots if s.index == idx), None)
        if snap is None:
            raise ValueError(f"snapshot {idx} not in preset (has {[s.index for s in self.snapshots]})")
        def apply(b: Block) -> Block:
            nb = Block(**{**b.__dict__, "params": dict(b.params)})
            for (dsp, key, pid), v in snap.values.items():
                if dsp == b.dsp and key == b.key:
                    nb.params[pid] = v
            return nb

        blocks = []
        for b in self.blocks:
            nb = apply(b)
            if (b.dsp, b.key) in snap.enabled:
                nb.enabled = snap.enabled[(b.dsp, b.key)]
            if b.cab is not None:           # an amp's cab follows the amp and takes the snapshot's cab values
                nb.cab = apply(b.cab)
                nb.cab.enabled = nb.enabled
            blocks.append(nb)
        out = HelixPreset(**{**self.__dict__, "blocks": blocks, "warnings": list(self.warnings)})
        # HX default is per-preset tempo; a snapshot's own @tempo only counts when the preset has none
        out.tempo = self.tempo or snap.tempo
        if snap.tempo and self.tempo and abs(float(snap.tempo) - float(self.tempo)) > 0.01:
            out.warnings.append(f"snapshot '{snap.name}' stores tempo {snap.tempo:g} but the preset tempo is "
                                f"{self.tempo:g} BPM; using the preset tempo (HX default 'Per Preset')")
        return out


_SKIP_MODEL = re.compile(r"(AppDSPFlow|Input|Output|Split|Merge|Join|Looper)", re.I)


def _mk_block(dsp: int, key: str, raw: dict) -> Optional[Block]:
    model = raw.get("@model")
    if not model or _SKIP_MODEL.search(model) and not model.startswith("HD2_VolPan"):
        return None
    info = model_info(model)
    params = {k: v for k, v in raw.items() if not k.startswith("@")}
    if "@mic" in raw:                       # legacy cabs keep the mic as an attribute
        params["@mic"] = raw["@mic"]
    return Block(
        dsp=dsp, key=key, model=model,
        name=info["n"] if info else model,
        category=(info.get("c") if info else None) or _guess_category(model),
        position=int(raw.get("@position", 0)), path=int(raw.get("@path", 0)),
        enabled=bool(raw.get("@enabled", True)), params=params,
        stereo=bool(raw.get("@stereo", False)), trails=raw.get("@trails"), known=info is not None,
    )


def _guess_category(model: str) -> str:
    for pre, cat in (("HD2_Amp", "Amp"), ("HD2_Preamp", "Preamp"), ("HD2_Cab", "Cab"), ("HD2_Dist", "Distortion"),
                     ("HD2_Delay", "Delay"), ("HD2_Reverb", "Reverb"), ("HD2_Comp", "Dynamics"), ("HD2_Gate", "Dynamics"),
                     ("HD2_EQ", "EQ"), ("HD2_Impulse", "IR")):
        if model.startswith(pre):
            return cat
    return "Unknown"


def parse(data: dict | str | Path) -> HelixPreset:
    src = None
    if isinstance(data, (str, Path)):
        src = str(data)
        data = json.loads(Path(data).read_text(encoding="utf-8-sig"))
    d = data.get("data", data)
    meta = d.get("meta", {})
    tone = d.get("tone", {})
    warnings: list[str] = []
    blocks: list[Block] = []
    parallel = False
    for dsp in (0, 1):
        dd = tone.get(f"dsp{dsp}")
        if not isinstance(dd, dict):
            continue
        cabs = {k: v for k, v in dd.items() if k.startswith("cab") and isinstance(v, dict)}
        for key, raw in dd.items():
            if not (key.startswith("block") and isinstance(raw, dict)):
                continue
            b = _mk_block(dsp, key, raw)
            if b is None:
                continue
            if not b.known:
                warnings.append(f"unknown Helix model {b.model} (newer firmware than the model database?)")
            cab_key = raw.get("@cab")
            if cab_key and cab_key in cabs:
                b.cab = _mk_block(dsp, cab_key, cabs[cab_key])
                if b.cab:
                    b.cab.enabled = b.enabled
                    b.cab.position = b.position
            if b.path == 1:
                parallel = True
            blocks.append(b)
        split = dd.get("split") or {}
        if isinstance(split, dict) and split.get("@enabled") is False:
            pass
    blocks.sort(key=lambda b: (b.dsp, b.position, b.path))
    if parallel:
        warnings.append("preset uses parallel paths (A/B); the SORAN chain is serial, so path B blocks are "
                        "placed after path A blocks at the same position")

    snapshots = []
    for i in range(8):
        s = tone.get(f"snapshot{i}")
        if not isinstance(s, dict) or s.get("@valid") is False:
            continue
        en = {}
        for dkey, bl in (s.get("blocks") or {}).items():
            dsp = int(dkey[3:]) if dkey.startswith("dsp") else 0
            for bk, on in bl.items():
                en[(dsp, bk)] = bool(on)
        vals = {}
        for dkey, bl in (s.get("controllers") or {}).items():
            dsp = int(dkey[3:]) if dkey.startswith("dsp") else 0
            for bk, ps in bl.items():
                for pid, c in ps.items():
                    if isinstance(c, dict) and "@value" in c:
                        vals[(dsp, bk, pid)] = c["@value"]
        snapshots.append(Snapshot(i, s.get("@name") or f"SNAPSHOT {i + 1}", s.get("@tempo"), en, vals))

    inp = (tone.get("dsp0") or {}).get("inputA") or {}
    input_gate = {k: inp[k] for k in ("noiseGate", "threshold", "decay") if k in inp} or None
    dev_id = d.get("device")
    tempo = (tone.get("global") or {}).get("@tempo")
    if tempo is None and snapshots:
        tempo = snapshots[0].tempo
    return HelixPreset(
        name=meta.get("name") or Path(src).stem if src else meta.get("name") or "Untitled",
        author=meta.get("author"), device=DEVICES.get(dev_id, f"device {dev_id}"), device_id=dev_id,
        firmware=meta.get("build_sha"), tempo=tempo, blocks=blocks, snapshots=snapshots,
        parallel=parallel, input_gate=input_gate, warnings=warnings, source_path=src,
    )


def delay_time_ms(b: Block, tempo: Optional[float]) -> Optional[float]:
    """Effective delay time in ms, honouring tempo sync."""
    if b.params.get("TempoSync1") and tempo:
        sel = b.params.get("SyncSelect1")
        if isinstance(sel, int) and 1 <= sel <= len(SYNC_NOTES):
            return note_beats(SYNC_NOTES[sel - 1]) * 60000.0 / float(tempo)
    # "Time" on most delays; Dual Delay has "Left Time"/"Right Time": the SORAN has one delay, so use the left
    for pid in ("Time", "Left Time"):
        t = b.params.get(pid)
        if isinstance(t, (int, float)) and not isinstance(t, bool):
            return float(t) * 1000.0
    return None


def summary(p: HelixPreset) -> str:
    lines = [f"{p.name} — {p.device} (fw {p.firmware}) by {p.author or '?'}; tempo {p.tempo}"]
    for b in p.blocks:
        lines.append(f"  dsp{b.dsp} {b.key:7} pos{b.position} path{'AB'[b.path]} {'ON ' if b.enabled else 'off'} "
                     f"{b.name} ({b.category})")
        if b.cab:
            lines.append(f"        + cab {b.cab.name}")
    for s in p.snapshots:
        lines.append(f"  snapshot {s.index}: {s.name} tempo={s.tempo}")
    return "\n".join(lines)
