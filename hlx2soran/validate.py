"""Software-only validation of a converted preset (nothing is sent to the pedal).

1. The record decodes with open-stomp's `Preset` and round-trips byte-for-byte.
2. Every module/model/parameter is inside the pedal catalogue (soran.validate).
3. The exact SysEx frames an install would send (`host.save_preset`) are generated, parsed back with
   `midi.Msg` and replayed through open-stomp's `DeviceState`: the state must end up holding this preset in the
   target slot, with this name and sound.
4. User-amp references point at a slot that (per the newest backup) holds the chosen capture's name, or will
   receive it through an upload.
5. The `.ospreset` file has the structure Open Stomp Manager reads (format, version, presets[], models[]).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Optional

from open_stomp import DeviceState, Module, Origin, Preset, midi
from open_stomp.midi import host

from . import soran


def check_ospreset(path: Path, user_amps: Optional[list] = None, target_slot: Optional[int] = None,
                   source_slot: int = 0) -> dict:
    d = json.loads(Path(path).read_text(encoding="utf-8"))
    res: dict = {"file": str(path), "checks": [], "ok": True}

    def check(name, ok, detail=""):
        res["checks"].append({"check": name, "ok": bool(ok), "detail": detail})
        res["ok"] &= bool(ok)

    check("format", d.get("format") == "open-stomp-presets" and d.get("version") == 1, f"{d.get('format')} v{d.get('version')}")
    check("one preset", isinstance(d.get("presets"), list) and len(d["presets"]) >= 1)
    for fp in d.get("presets", []):
        raw = bytes.fromhex(fp["record"])
        check("record length 110", len(raw) == 110, str(len(raw)))
        p = Preset.from_raw(raw)
        check("round trip", p.to_raw() == raw)
        check("constant byte 8 = 0x62", raw[8] == 0x62, hex(raw[8]))
        check("valid chain", sorted(raw[82:90]) == list(range(8)), raw[82:90].hex())
        check("name", p.name == fp["name"] and all(" " <= c <= "~" for c in p.name), repr(p.name))
        for m in Module.EFFECTS:
            ms = p.module(m)
            ok = 0 <= ms.model < len(m.models)
            pdefs = m.params(ms.model)
            for pd in pdefs:
                v = ms.params[pd.slot]
                hi = len(pd.choices) - 1 if pd.choices else 100
                ok &= 0 <= v <= hi
            check(f"{m.label} in catalogue", ok, f"{m.model_name(ms.model)}")
        amp = p.module(Module.AMP)
        if amp.model >= soran.USER_BASE:
            slot = amp.model - soran.USER_BASE
            names = {m["slot"]: m["name"] for m in d.get("models", []) if m.get("kind") == "amp"}
            check("user amp listed in models[]", slot in names, f"USER AMP {slot + 1:02}")
            if user_amps is not None and slot in names:
                on = (user_amps[slot] or "").strip()
                if on == names[slot].strip():
                    check("capture present on pedal (by name)", True, on)
                else:
                    has_data = any(m.get("slot") == slot and (m.get("converted") or m.get("source"))
                                   for m in d.get("models", []))
                    check("capture uploadable (data in file)", has_data,
                          f"pedal slot holds {on!r}; file {'has' if has_data else 'lacks'} model data")
        # wire-level: replay the install frames through DeviceState
        slot = fp["index"] if target_slot is None else target_slot
        p.index = slot
        frames = host.save_preset(source_slot, p)
        st = DeviceState()
        kinds = []
        for f in frames:
            mm = midi.Msg.parse(f)
            kinds.append(f"{mm.cmd:#04x}" if mm.cmd is not None else f[:1].hex())
            st.apply(f, Origin.HOST)
        got = st.stored(slot)
        check("save frames decode to this preset", got is not None and got.same_sound(p),
              f"{len(frames)} frames ({', '.join(kinds)}) -> P{slot + 1:02}")
        check("save frames carry the name", got is not None and got.name == p.name,
              repr(got.name if got else None))
        res["describe"] = soran.describe_record(p)
    for m in d.get("models", []):
        check(f"model entry {m.get('kind')} {m.get('slot')}", m.get("kind") in ("amp", "ir") and 0 <= m.get("slot", -1) <= 9
              and isinstance(m.get("name"), str) and len(m["name"]) <= 31, m.get("name", ""))
        if m.get("converted"):
            import base64
            n = len(base64.b64decode(m["converted"]["data"])) // 4
            check("converted model = 2048 floats", n == 2048, str(n))
    return res
