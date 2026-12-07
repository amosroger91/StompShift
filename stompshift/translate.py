"""Translate a parsed Helix preset into a SORAN patch plus a compatibility report.

Every decision lands in the report: which Helix block went where, how each value was converted, and what
could not be reproduced. Values whose units on the SORAN side are not verified are flagged as such.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Optional

from . import helix_map as H
from . import soran as S
from .hlx import Block, HelixPreset, delay_time_ms, param_specs


@dataclass
class ReportItem:
    helix: str                 # "Essex A15 [Amp] (dsp0 block2)"
    status: str                # mapped | approximate | dropped | merged | info
    target: Optional[str]      # "AMP: Voxy 30HW"
    notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {"helix": self.helix, "status": self.status, "target": self.target, "notes": self.notes}


@dataclass
class Capture:
    """A NAM capture chosen for the amp (see nam_select)."""
    name: str                  # name as it will appear on the pedal (USER AMP slot name)
    source: str                # "pedal slot", "local file", "TONE3000"
    path: Optional[str] = None
    url: Optional[str] = None
    pedal_slot: Optional[int] = None   # 0-9 if already on the pedal, or the slot to upload into
    license: Optional[str] = None
    creator: Optional[str] = None
    tone_id: Optional[int] = None

    def to_dict(self) -> dict:
        return dict(self.__dict__)


@dataclass
class Conversion:
    patch: S.SoranPatch
    report: list[ReportItem]
    warnings: list[str]
    amp_block: Optional[Block]
    amp_info: Optional[H.AmpInfo]
    capture: Optional[Capture]
    snapshot: Optional[int]
    unverified_units: list[str]

    def to_dict(self) -> dict:
        return {
            "patch": self.patch.to_dict(), "report": [r.to_dict() for r in self.report],
            "warnings": self.warnings, "snapshot": self.snapshot,
            "amp": None if self.amp_info is None else {
                "helix_model": self.amp_block.model if self.amp_block else None,
                "helix_name": self.amp_block.name if self.amp_block else None,
                "real": self.amp_info.real, "soran_stock": self.amp_info.soran_amp,
                "confidence": self.amp_info.confidence, "query": self.amp_info.query},
            "capture": self.capture.to_dict() if self.capture else None,
            "unverified_units": self.unverified_units,
        }


def pct(x: Optional[float], default: int = 50) -> int:
    return default if x is None else max(0, min(100, int(round(x * 100))))


def _label(b: Block) -> str:
    return f"{b.name} [{b.category}] (dsp{b.dsp} {b.key}{', off' if not b.enabled else ''})"


def _first(b: Block, *pids: str) -> Optional[str]:
    for p in pids:
        if p in b.params and not isinstance(b.params[p], bool):
            return p
    return None


def _norm_first(b: Block, *pids: str) -> tuple[Optional[float], Optional[str]]:
    p = _first(b, *pids)
    return (b.norm(p), p) if p else (None, None)


def _mix_level(b: Block) -> tuple[int, str]:
    """Wet level for SORAN delay/reverb LEVEL from Helix Mix (percent)."""
    v = b.params.get("Mix")
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return pct(float(v)), f"LEVEL {pct(float(v))} from Mix {float(v) * 100:.0f}% (SORAN LEVEL scale assumed = mix %)"
    return 50, "LEVEL 50 (no Mix parameter)"


# --------------------------------------------------------------------------------------------------
def translate(preset: HelixPreset, snapshot: Optional[int] = 0, capture: Optional[Capture] = None,
              name: Optional[str] = None, volume: int = 80) -> Conversion:
    p = preset.with_snapshot(snapshot) if preset.snapshots and snapshot is not None else preset
    tempo = p.tempo or 120.0
    report: list[ReportItem] = []
    warnings = list(p.warnings)
    unverified: list[str] = []
    mods: dict[str, S.ModuleSetting] = {}
    order: list[str] = []          # SORAN modules in Helix signal order
    used: dict[str, Block] = {}
    cut_blocks: list[Block] = []

    def claim(module: str, b: Block) -> bool:
        if module in used:
            prev = used[module]
            better = b.enabled and not prev.enabled
            if not better:
                report.append(ReportItem(_label(b), "dropped", None,
                                         [f"SORAN has one {module} block; kept {prev.name}"
                                          f"{' (enabled)' if prev.enabled else ''}"]))
                return False
            for r in report:
                if r.helix == _label(prev):
                    r.status, r.target = "dropped", None
                    r.notes.append(f"replaced by enabled {b.name} (SORAN has one {module} block)")
            order.remove(module)
        used[module] = b
        order.append(module)
        return True

    # Classify blocks; OD/FX takes either a drive or a compressor: enabled drive > enabled comp > others.
    od_candidates = [b for b in p.blocks if b.category in ("Distortion", "Dynamics") and b.model in
                     {**H.DRIVES, **H.COMPRESSORS}]
    od_pick = None
    if od_candidates:
        rank = lambda b: (b.enabled, b.model in H.DRIVES)  # noqa: E731
        od_pick = max(od_candidates, key=rank)

    amp_block = None
    amp_info = None
    for b in p.blocks:
        cat = b.category
        if cat in ("Amp", "Preamp"):
            key = H.amp_key(b.model)
            info = H.AMPS.get(key) if key else None
            if info is None:
                report.append(ReportItem(_label(b), "dropped", None,
                                         ["no mapping for this amp model (bass/mic preamp or newer than the table)"]))
                continue
            if not claim("AMP", b):
                continue
            amp_block, amp_info = b, info
            _amp(b, info, capture, mods, report)
            cab = b.cab
            if cat == "Preamp" and cab is None:
                report.append(ReportItem(_label(b), "info", None, ["preamp only in Helix; a matching SORAN cab is "
                                                                   "added so the pedal output is speaker-voiced"]))
            if cab is not None:
                claim("CAB", cab)
                _cab(cab, info.soran_cab, mods, report, unverified)
            elif "CAB" not in used:
                used["CAB"] = b
                order.append("CAB")
                mods["CAB"] = S.ModuleSetting("CAB", True, S.model_index("CAB", info.soran_cab),
                                              {"MIC": 4, "POSITION": 1, "LOW CUT": 0, "HIGH CUT": 100, "VOLUME": 50})
                report.append(ReportItem(f"(amp {b.name} has no cab)", "approximate", f"CAB: {info.soran_cab}",
                                         ["SORAN cab added to match the amp; no Helix cab to copy settings from"]))
        elif cat == "Cab":
            target = H.keyword_lookup(b.name, H.CAB_KEYWORDS) or (amp_info.soran_cab if amp_info else "Voxy 212")
            if claim("CAB", b):
                _cab(b, target, mods, report, unverified)
        elif cat == "IR":
            report.append(ReportItem(_label(b), "dropped", None,
                                     ["Helix IR blocks reference an impulse-response file that is not inside the .hlx; "
                                      "load the IR WAV into a SORAN USER IR slot by hand if you have it"]))
            if amp_info and "CAB" not in used:
                used["CAB"] = b
                order.append("CAB")
                mods["CAB"] = S.ModuleSetting("CAB", True, S.model_index("CAB", amp_info.soran_cab),
                                              {"MIC": 4, "POSITION": 1, "LOW CUT": 0, "HIGH CUT": 100, "VOLUME": 50})
        elif cat in ("Distortion", "Dynamics"):
            if b.model in ("HD2_GateNoiseGate", "HD2_GateHardGate", "HD2_GateHorizonGate"):
                if claim("GATE", b):
                    _gate_block(b, mods, report)
                continue
            if b is od_pick:
                claim("OD/FX", b)
                _odfx(b, mods, report)
            elif b in od_candidates:
                report.append(ReportItem(_label(b), "dropped", None,
                                         [f"SORAN has one OD/FX block; kept {od_pick.name if od_pick else '-'}"]))
            else:
                report.append(ReportItem(_label(b), "dropped", None, ["no comparable SORAN OD/FX model"]))
        elif cat == "Modulation":
            target = H.keyword_lookup(b.name, H.MOD_KEYWORDS)
            if target is None:
                report.append(ReportItem(_label(b), "dropped", None, ["no comparable SORAN modulation model"]))
            elif claim("MOD", b):
                _mod(b, target, mods, report)
        elif cat == "Delay":
            target = H.keyword_lookup(b.name, H.DELAY_KEYWORDS) or "Digital Delay"
            if claim("DELAY", b):
                _delay(b, target, tempo, mods, report, unverified)
        elif cat == "Reverb":
            target = H.keyword_lookup(b.name, H.REVERB_KEYWORDS) or "Hall"
            if claim("REVERB", b):
                _reverb(b, target, mods, report)
        elif cat == "EQ":
            if b.model == "L6SPB_AcousGtrSim":
                report.append(ReportItem(_label(b), "dropped", None, ["acoustic simulator: no SORAN equivalent"]))
            elif b.model == "HD2_EQLowCutHighCut":
                cut_blocks.append(b)
            elif claim("EQ", b):
                _eq(b, mods, report, unverified)
        elif cat == "Volume/Pan":
            report.append(ReportItem(_label(b), "dropped", None,
                                     ["volume/pan blocks have no SORAN block (a Dual Stomp expression pedal is not "
                                      "addressable over USB); use the preset VOL instead"]))
        else:
            report.append(ReportItem(_label(b), "dropped", None, [f"no SORAN equivalent for {cat} blocks"]))

    for b in cut_blocks:
        _fold_cuts(b, mods, report, unverified)

    # Helix input gate -> SORAN GATE (if no gate block was used)
    if "GATE" not in used:
        _input_gate(preset, mods, report)

    # Fill modules the Helix preset didn't use: present but off, keeping the base record's settings.
    chain = _chain(order)
    patch = S.SoranPatch(name or preset.name, mods, chain, volume)
    errs = S.validate(patch)
    if errs:
        raise AssertionError("translator produced an invalid patch: " + "; ".join(errs))
    return Conversion(patch, report, warnings, amp_block, amp_info, capture, snapshot, sorted(set(unverified)))


def _chain(order: list[str]) -> list[str]:
    """Helix order for the modules used; unused modules keep their default positions."""
    placed = [m for m in order]
    slots = [i for i, m in enumerate(S.DEFAULT_CHAIN) if m in placed]
    chain = list(S.DEFAULT_CHAIN)
    for i, m in zip(slots, placed):
        chain[i] = m
    return chain


# ---------------------------------------------------------------------------------------- blocks
def _amp(b: Block, info: H.AmpInfo, capture: Optional[Capture], mods, report):
    drive, dp = _norm_first(b, "Drive", "Gain")
    bass, _ = _norm_first(b, "Bass")
    mid, mp = _norm_first(b, "Mid", "Middle")
    treble, _ = _norm_first(b, "Treble")
    pres, pp = _norm_first(b, "Presence")
    chvol, _ = _norm_first(b, "ChVol")
    notes = [f"Helix {b.name} is based on the {info.real}"]
    if capture is not None and capture.pedal_slot is not None:
        model = S.USER_BASE + capture.pedal_slot
        params = {"GAIN": 50, "BASS": pct(bass), "MIDDLE": pct(mid), "TREBLE": pct(treble),
                  "PRESENCE": pct(pres), "MASTER": 50}
        notes.append(f"NAM capture '{capture.name}' ({capture.source}) in USER AMP {capture.pedal_slot + 1:02}")
        notes.append(f"gain comes from the capture (fixed); Helix Drive was {b.display(dp) if dp else '?'}")
        notes.append("tone-stack knobs copied from Helix as a starting point; on user amps they act on the pedal's "
                     "own EQ, not the captured amp's tone stack")
        notes.append(f"stock alternative: {info.soran_amp}")
        mods["AMP"] = S.ModuleSetting("AMP", b.enabled, model, params)
        report.append(ReportItem(_label(b), "approximate", f"AMP: USER AMP {capture.pedal_slot + 1:02} ({capture.name})",
                                 notes))
        return
    params = {"GAIN": pct(drive), "BASS": pct(bass), "MIDDLE": pct(mid), "TREBLE": pct(treble),
              "PRESENCE": pct(pres), "MASTER": pct(chvol)}
    if mp is None:
        notes.append("Helix model has no Mid control (e.g. AC-style 'Cut'); MIDDLE left at 50")
    if pp is None:
        notes.append("no Presence control; PRESENCE left at 50")
    if "Cut" in b.params:
        notes.append(f"Helix 'Cut' {b.display('Cut')} (treble cut) has no SORAN control")
    notes.append(f"knobs copied 1:1 (Helix 0-10 -> SORAN 0-100); MASTER from Ch Vol. Confidence {info.confidence}")
    mods["AMP"] = S.ModuleSetting("AMP", b.enabled, S.model_index("AMP", info.soran_amp), params)
    report.append(ReportItem(_label(b), "approximate", f"AMP: {info.soran_amp}", notes))


def _mic_from_helix(b: Block) -> tuple[int, str]:
    mics = S.enum_choices("CAB", 0, "MIC")
    if "Mic" in b.params:                         # new CabMicIr cabs: index into the same 0-15 Helix mic list
        idx = int(b.params["Mic"])
    else:
        idx = int(b.params.get("@mic", b.params.get("mic", 0)) or 0)
    name = H.LEGACY_MIC.get(idx, "SM57")
    return mics.index(name), name


def _cab(b: Block, target: str, mods, report, unverified):
    raw = dict(b.params)
    mic_idx, mic_name = _mic_from_helix(b)
    notes = []
    pos = 1
    if "Position" in raw and isinstance(raw["Position"], (int, float)):
        x = float(raw["Position"])            # 0 = centre of the cone .. 1 = edge
        pos = 2 if x < 1 / 3 else (1 if x < 2 / 3 else 0)
        notes.append(f"mic position {x:.2f} -> {S.enum_choices('CAB', 0, 'POSITION')[pos]}")
    else:
        notes.append("legacy Helix cab has no position; POSITION = MIDDLE")
    lc = raw.get("LowCut", 19.9)
    hc = raw.get("HighCut", raw.get("High Cut", 20100.0))
    lcr = S.low_cut_raw(float(lc))
    hcr = S.high_cut_raw(float(hc))
    t = S.tables()
    notes.append(f"LOW CUT {lc:.0f} Hz -> raw {lcr} ({t['cab_low_cut_hz'][lcr]} Hz); HIGH CUT {hc:.0f} Hz -> raw {hcr} "
                 f"({t['cab_high_cut_hz'][hcr]} Hz) [official app display tables]")
    if float(hc) < 5000:
        notes.append(f"Helix high cut {hc:.0f} Hz is below the SORAN minimum (5000 Hz)")
    unverified.append("CAB LOW/HIGH CUT: Hz from the official app's display tables, not yet measured on the pedal")
    if "Distance" in raw:
        notes.append(f"mic distance {raw['Distance']}\" has no SORAN control")
    notes.append(f"Helix mic -> {mic_name}")
    if b.params.get("Level") not in (None, 0, 0.0):
        notes.append(f"cab level {b.display('Level')} not transferred (VOLUME kept at 50)")
    params = {"MIC": mic_idx, "POSITION": pos, "LOW CUT": lcr, "HIGH CUT": hcr, "VOLUME": 50}
    mods["CAB"] = S.ModuleSetting("CAB", True, S.model_index("CAB", target), params)
    report.append(ReportItem(_label(b), "approximate", f"CAB: {target}", notes))


def _odfx(b: Block, mods, report):
    if b.model in H.DRIVES:
        target, real, conf, pmap = H.DRIVES[b.model]
        model = S.model_index("OD/FX", target)
        params = {}
        notes = [f"{b.name} is based on the {real}; SORAN {target} (confidence {conf})"]
        for sp in S.param_names("OD/FX", model):
            hp = pmap.get(sp)
            if hp and hp in b.params:
                params[sp] = pct(b.norm(hp))
                notes.append(f"{sp} {params[sp]} <- {hp} {b.display(hp)}")
            else:
                params[sp] = 50
                notes.append(f"{sp} 50 (no Helix counterpart)")
        mods["OD/FX"] = S.ModuleSetting("OD/FX", b.enabled, model, params)
        report.append(ReportItem(_label(b), "approximate", f"OD/FX: {target}", notes))
        return
    target, real, conf = H.COMPRESSORS[b.model]
    model = S.model_index("OD/FX", target)
    names = S.param_names("OD/FX", model)
    notes = [f"{b.name} ({real}) -> SORAN {target} (confidence {conf})"]
    # amount: Sensitivity / Sustain / Threshold (inverted) / Ratio ; output: Level / Output
    amt, ap = _norm_first(b, "Sensitivity", "Sustain", "Compression", "PeakReduction")
    if amt is None:
        th, ap = _norm_first(b, "Threshold", "Mid Thresh")
        amt = None if th is None else 1.0 - th
    lvl, lp = _norm_first(b, "Level", "Output", "Gain")
    params = {}
    for sp in names:
        if sp in ("SENSITIVITY", "SUSTAIN"):
            params[sp] = pct(amt)
            notes.append(f"{sp} {params[sp]} <- {ap or 'default'}")
        else:
            params[sp] = 50 if lvl is None else pct(lvl)
            notes.append(f"{sp} {params[sp]} <- {lp or 'default'}")
    if b.model == "HD2_Compressor3BandComp":
        notes.append("multiband compression collapses to a single-band comp")
    mods["OD/FX"] = S.ModuleSetting("OD/FX", b.enabled, model, params)
    report.append(ReportItem(_label(b), "approximate", f"OD/FX: {target}", notes))


MOD_SOURCES = {
    "RATE": ("Speed", "Rate", "SpeedHz"), "SPEED": ("Speed", "Rate"), "DEPTH": ("Depth", "Intensity"),
    "INTENSITY": ("Depth", "Intensity", "Mix"), "WIDTH": ("Width", "Depth"), "FEEDBACK": ("Feedback", "Regen"),
    "LEVEL": ("Mix",), "MIX": ("Mix",), "TONE": ("Tone", "Bright"), "VOLUME": ("Mix",),
}


def _mod(b: Block, target: str, mods, report):
    model = S.model_index("MOD", target)
    params, notes = {}, [f"{b.name} -> SORAN {target}"]
    for sp in S.param_names("MOD", model):
        if S.enum_choices("MOD", model, sp):
            params[sp] = 1 if (sp == "MODE" and target == "Uni Vibe" and "Vibrato" in str(b.params.get("Mode", ""))) else 0
            notes.append(f"{sp} = {S.enum_choices('MOD', model, sp)[params[sp]]}")
            continue
        v, hp = _norm_first(b, *MOD_SOURCES.get(sp, ()))
        if sp in ("L", "R"):
            v, hp = (0.2 if sp == "L" else 0.8), None
        params[sp] = pct(v)
        notes.append(f"{sp} {params[sp]} <- {hp + ' ' + b.display(hp) if hp else 'default'}")
    notes.append("rates/depths copied as position within the Helix range (SORAN units unpublished)")
    mods["MOD"] = S.ModuleSetting("MOD", b.enabled, model, params)
    report.append(ReportItem(_label(b), "approximate", f"MOD: {target}", notes))


def _delay(b: Block, target: str, tempo: float, mods, report, unverified):
    model = S.model_index("DELAY", target)
    ms = delay_time_ms(b, tempo)
    notes = [f"{b.name} -> SORAN {target}"]
    if ms is None:
        ms = 500.0
        notes.append("no delay time in this block: 500 ms used, set it by ear or tap")
    if b.params.get("TempoSync1"):
        sel = b.params.get("SyncSelect1")
        notes.append(f"tempo-synced {b.display('SyncSelect1')} at {tempo:g} BPM = {ms:.0f} ms "
                     "(SORAN has no delay tempo sync; time is fixed)")
    raw_t, ok = S.delay_time_raw(ms or 500.0)
    if not ok:
        unverified.append("DELAY TIME: raw->ms curve not measured; assumed linear 0-100 = 0-"
                          f"{S.calibration().get('delay_time_assumed_max_ms', 1000)} ms")
        notes.append(f"TIME raw {raw_t} for target {ms:.0f} ms — UNVERIFIED (calibrate, or set by ear/tap)")
    else:
        notes.append(f"TIME raw {raw_t} for {ms:.0f} ms (calibrated)")
    fb = b.params.get("Feedback")
    params = {"TIME": raw_t, "FEEDBACK": pct(fb if isinstance(fb, (int, float)) else None)}
    lvl, ln = _mix_level(b)
    params["LEVEL"] = lvl
    notes.append(f"FEEDBACK {params['FEEDBACK']} <- {b.display('Feedback') if 'Feedback' in b.params else 'default'}")
    notes.append(ln)
    if "MOD" in S.param_names("DELAY", model):
        d, dp = _norm_first(b, "Depth", "Mod Depth")
        params["MOD"] = pct(d)
        notes.append(f"MOD {params['MOD']} <- {dp or 'default'}")
    for p in ("LowCut", "HighCut", "Scale", "Spread", "Headroom", "Wow", "Flutter"):
        if p in b.params:
            notes.append(f"Helix {p} {b.display(p)} not available")
    if b.trails:
        notes.append("Helix trails on; SORAN trail behaviour not documented")
    mods["DELAY"] = S.ModuleSetting("DELAY", b.enabled, model, params)
    report.append(ReportItem(_label(b), "approximate", f"DELAY: {target}", notes))


def _reverb(b: Block, target: str, mods, report):
    model = S.model_index("REVERB", target)
    names = S.param_names("REVERB", model)
    notes = [f"{b.name} -> SORAN {target}"]
    params = {}
    for sp in names:
        if sp == "LEVEL":
            params[sp], n = _mix_level(b)
            notes.append(n)
        elif sp == "DECAY":
            spec = param_specs(b.model).get("Decay")
            v = b.params.get("Decay")
            if spec and isinstance(v, (int, float)) and spec.control.startswith("time_sec") and spec.max > spec.min:
                # seconds: position on a log scale of the Helix range
                x = (math.log(max(float(v), 0.1)) - math.log(max(spec.min, 0.1))) / (math.log(spec.max) - math.log(max(spec.min, 0.1)))
                params[sp] = pct(x)
                notes.append(f"DECAY {params[sp]} <- {float(v):.1f} s (log position in Helix range)")
            else:
                params[sp] = pct(b.norm("Decay"))
                notes.append(f"DECAY {params[sp]} <- {b.display('Decay') if 'Decay' in b.params else 'default'}")
        elif sp == "TONE":
            t, tp = _norm_first(b, "Tone")
            if t is None and "HighCut" in b.params:
                hc = float(b.params["HighCut"])
                t = (math.log(hc) - math.log(500)) / (math.log(20100) - math.log(500))
                tp = "HighCut"
            params[sp] = pct(t)
            notes.append(f"TONE {params[sp]} <- {tp or 'default'}")
        elif sp == "PRE DELAY":
            pd = b.params.get("Predelay")
            params[sp] = pct(b.norm("Predelay")) if pd is not None else 20
            notes.append(f"PRE DELAY {params[sp]} <- Predelay {b.display('Predelay') if pd is not None else '-'} "
                         "(SORAN pre-delay curve unpublished)")
        elif sp == "SHIMMER":
            v, vp = _norm_first(b, "PitchMix", "Intensity", "Balance")
            params[sp] = pct(v)
            notes.append(f"SHIMMER {params[sp]} <- {vp or 'default'}")
        elif sp == "DEPTH":
            v, vp = _norm_first(b, "Depth")
            params[sp] = pct(v)
            notes.append(f"DEPTH {params[sp]} <- {vp or 'default'}")
    for p in ("Rate", "Depth", "Mod Mix", "Pitch1", "Pitch2", "Xover", "Delay", "LowCut"):
        if p in b.params and not (p == "Depth" and "DEPTH" in names):
            notes.append(f"Helix {p} {b.display(p)} not available")
    mods["REVERB"] = S.ModuleSetting("REVERB", b.enabled, model, params)
    report.append(ReportItem(_label(b), "approximate", f"REVERB: {target}", notes))


def _gate_block(b: Block, mods, report):
    th, _ = _norm_first(b, "Threshold", "Thresh")
    dc, _ = _norm_first(b, "Decay", "Release")
    mods["GATE"] = S.ModuleSetting("GATE", b.enabled, 0, {"THRESHOLD": pct(th, 20), "DECAY": pct(dc)})
    report.append(ReportItem(_label(b), "approximate", "GATE: Noise Gate",
                             ["threshold/decay copied as position in Helix range (SORAN units unpublished)"]))


def _input_gate(preset: HelixPreset, mods, report):
    g = preset.input_gate
    if g and g.get("noiseGate"):
        th = float(g.get("threshold", -48.0))        # dB, Helix input gate range -96..0
        dc = float(g.get("decay", 0.5))
        mods["GATE"] = S.ModuleSetting("GATE", True, 0, {"THRESHOLD": pct((th + 96.0) / 96.0), "DECAY": pct(dc)})
        report.append(ReportItem("Helix input noise gate", "approximate", "GATE: Noise Gate",
                                 [f"threshold {th:.0f} dB -> position in -96..0 dB; SORAN threshold units unpublished"]))
    else:
        mods["GATE"] = S.ModuleSetting("GATE", False, 0, {"THRESHOLD": 20, "DECAY": 50})
        report.append(ReportItem("Helix input", "info", "GATE: off", ["Helix input gate off; SORAN gate off"]))


SOR6 = [100, 220, 500, 1200, 2500, 6400]
SOR10 = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]


def _peak(f, f0, g, q):
    if f0 <= 0:
        return 0.0
    x = math.log2(f / f0)
    bw = 1.0 / max(q, 0.1)
    return g * math.exp(-0.5 * (x / (bw / 2.0)) ** 2)


def _shelf(f, f0, g, low=True):
    x = math.log2(f / f0)
    s = 1.0 / (1.0 + math.exp(4 * x))
    return g * (s if low else 1.0 - s)


def _fold_cuts(b: Block, mods, report, unverified):
    """A Low/High Cut EQ block becomes the SORAN cab's LOW/HIGH CUT (the narrower of the two wins)."""
    cab = mods.get("CAB")
    if cab is None:
        report.append(ReportItem(_label(b), "dropped", None, ["Low/High Cut needs a SORAN cab to carry it; no cab here"]))
        return
    if not b.enabled:
        report.append(ReportItem(_label(b), "dropped", None, ["Low/High Cut is bypassed in this preset; cab cuts unchanged"]))
        return
    lc = float(b.params.get("LowCut", 19.9))
    hc = float(b.params.get("HighCut", 20100.0))
    t = S.tables()
    lcr = max(cab.params["LOW CUT"], S.low_cut_raw(lc))
    hcr = min(cab.params["HIGH CUT"], S.high_cut_raw(hc))
    cab.params["LOW CUT"], cab.params["HIGH CUT"] = lcr, hcr
    notes = [f"Low Cut {lc:.0f} Hz / High Cut {hc:.0f} Hz -> CAB LOW CUT {t['cab_low_cut_hz'][lcr]} Hz, "
             f"HIGH CUT {t['cab_high_cut_hz'][hcr]} Hz"]
    if hc < 5000:
        notes.append(f"high cut {hc:.0f} Hz is below the SORAN minimum (5000 Hz)")
    if lc > 1000:
        notes.append(f"low cut {lc:.0f} Hz is above the SORAN maximum (1000 Hz)")
    unverified.append("CAB LOW/HIGH CUT: Hz from the official app's display tables, not yet measured on the pedal")
    report.append(ReportItem(_label(b), "approximate", "CAB: LOW/HIGH CUT", notes))


def _eq(b: Block, mods, report, unverified):
    """Evaluate the Helix EQ curve at the SORAN band centres (approximate filter shapes)."""
    P = b.params
    curve = None
    notes = [f"{b.name}: response sampled at the SORAN band centres"]
    if b.model == "HD2_EQGraphic10Band":
        keys = [k for k in P if not isinstance(P[k], bool) and k.lower().startswith(("31", "62", "125", "250", "500",
                                                                                       "1k", "2k", "4k", "8k", "16k"))]
        if len(keys) >= 10:
            gains = [float(P[k]) for k in keys[:10]]
            curve = lambda f: gains[min(range(10), key=lambda i: abs(math.log(f / SOR10[i])))]  # noqa: E731
            notes = ["10 Band Graphic -> SORAN 10-band EQ (same band centres)"]
    elif b.model == "HD2_EQSimple3Band":
        lo, mid, hi = (float(P.get(k, P.get(alt, 0))) for k, alt in
                       (("LowGain", "Bass"), ("MidGain", "Mid"), ("HighGain", "Treble")))
        mf = float(P.get("MidFreq", 750))
        curve = lambda f: _shelf(f, 200, lo) + _peak(f, mf, mid, 0.7) + _shelf(f, 3000, hi, low=False)  # noqa: E731
    elif b.model == "HD2_EQParametric":
        g = lambda k, d=0.0: float(P.get(k, d))  # noqa: E731
        curve = lambda f: (_shelf(f, g("LowFreq", 100), g("LowGain")) + _peak(f, g("MidFreq", 1000), g("MidGain"), g("MidQ", 0.7))  # noqa: E731
                           + _shelf(f, g("HighFreq", 5000), g("HighGain"), low=False))
    elif b.model == "HD2_EQLowShelfHighShelf":
        curve = lambda f: (_shelf(f, float(P.get("LowFreq", 100)), float(P.get("LowGain", 0)))  # noqa: E731
                           + _shelf(f, float(P.get("HighFreq", 5000)), float(P.get("HighGain", 0)), low=False))
    elif b.model == "HD2_CaliQ":
        bands = [(80, "80Hz"), (240, "240Hz"), (750, "750Hz"), (2200, "2200Hz"), (6600, "6600Hz")]
        gains = [(f, float(P.get(k, 0))) for f, k in bands]
        curve = lambda f: sum(_peak(f, f0, g, 1.0) for f0, g in gains)  # noqa: E731
        notes.append("Cali Q graphic: bands approximated as Q 1.0 peaks")
    elif b.model == "HD2_EQSimpleTilt":
        t = float(P.get("Tilt", 0))
        curve = lambda f: max(-12, min(12, t * math.log2(f / 1000) / 4))  # noqa: E731
    if curve is None:
        report.append(ReportItem(_label(b), "dropped", None, ["EQ type not modelled; use the CAB LOW/HIGH CUT or "
                                                              "the SORAN EQ by ear"]))
        return
    if b.model == "HD2_EQGraphic10Band":
        bands = SOR10
        names = S.param_names("EQ", 1)
        params = {"GAIN": 50, "VOLUME": 50}
        for n, f in zip(names[1:11], bands):
            params[n], _ = S.eq_db_raw(curve(f))
        model = 1
    else:
        names = S.param_names("EQ", 0)
        params = {}
        for n, f in zip(names, SOR6):
            params[n], _ = S.eq_db_raw(curve(f))
        model = 0
    notes.append("dB per slider step assumed ±12 dB at the ends — UNVERIFIED")
    unverified.append("EQ: raw->dB scale assumed ±12 dB")
    mods["EQ"] = S.ModuleSetting("EQ", b.enabled, model, params)
    report.append(ReportItem(_label(b), "approximate", f"EQ: {S.MODULES['EQ'].model_name(model)}", notes))
