from stompshift import hlx, soran
from stompshift.translate import Capture, translate


def test_translate_verse(hlx_path):
    c = translate(hlx.parse(hlx_path), snapshot=0, name="Synthetic")
    m = c.patch.modules
    assert m["AMP"].model_name == "Voxy 30HW" and m["AMP"].params["GAIN"] == 35 and m["AMP"].params["MASTER"] == 60
    assert m["CAB"].model_name == "Voxy 212"
    assert m["OD/FX"].model_name == "Red Comp" and m["OD/FX"].on     # enabled comp wins over the bypassed drive
    assert m["DELAY"].model_name == "Digital Delay" and m["DELAY"].on  # the enabled delay of two
    assert m["REVERB"].model_name == "Shimmer" and m["REVERB"].params["LEVEL"] == 40
    assert m["GATE"].on                                                   # from the Helix input gate
    assert m["EQ"].model_name == "6-band EQ"
    assert not soran.validate(c.patch)
    statuses = {r.helix.split(" [")[0]: r.status for r in c.report}
    assert statuses["Minotaur"] == "dropped" and statuses["Transistor Tape"] == "dropped"
    assert any("DELAY TIME" in u for u in c.unverified_units)


def test_translate_lead_snapshot(hlx_path):
    c = translate(hlx.parse(hlx_path), snapshot=1)
    m = c.patch.modules
    assert m["OD/FX"].model_name == "Klone" and m["OD/FX"].params == {"VOLUME": 70, "DRIVE": 30, "TONE": 60}
    assert m["MOD"].model_name == "Chorus-1" and m["MOD"].on
    assert m["REVERB"].params["LEVEL"] == 60                              # snapshot controller value


def test_chain_follows_helix_order(hlx_path):
    c = translate(hlx.parse(hlx_path), snapshot=0)
    used = [x for x in c.patch.chain if x in ("OD/FX", "AMP", "CAB", "DELAY", "REVERB")]
    assert used == ["OD/FX", "AMP", "CAB", "DELAY", "REVERB"]
    assert sorted(c.patch.chain) == sorted(soran.DEFAULT_CHAIN)


def test_capture_routes_amp_to_user_slot(hlx_path):
    cap = Capture("Vox AC30 TB Clean", "local file", path="x.nam", pedal_slot=4)
    c = translate(hlx.parse(hlx_path), snapshot=0, capture=cap)
    assert c.patch.modules["AMP"].model == 34 and c.patch.modules["AMP"].model_name == "USER AMP 05"


def test_cab_cut_tables():
    assert soran.low_cut_raw(20) == 0 and soran.low_cut_raw(1000) == 100
    assert soran.high_cut_raw(20000) == 100 and soran.high_cut_raw(5000) == 0
    assert soran.tables()["cab_low_cut_hz"][soran.low_cut_raw(80)] in (78, 81)


def _with_eq(hlx_path, model, params):
    """The synthetic preset with its EQ block swapped for another Helix EQ model (synthetic test data)."""
    import json
    d = json.loads(hlx_path.read_text(encoding="utf-8"))

    def walk(o):
        if isinstance(o, dict):
            if str(o.get("@model", "")).startswith("HD2_EQ"):
                keep = {k: v for k, v in o.items() if k.startswith("@")}
                o.clear()
                o.update(keep, **params)
                o["@model"] = model
                o["@enabled"] = True
                return True
            return any(walk(v) for v in o.values())
        if isinstance(o, list):
            return any(walk(v) for v in o)
        return False

    assert walk(d)
    return hlx.parse(d)


def test_simple_eq_uses_helix_param_names(hlx_path):
    # Helix stores Simple EQ as LowGain/MidGain/HighGain; a +6 dB low shelf must not come out flat
    c = translate(_with_eq(hlx_path, "HD2_EQSimple3Band", {"LowGain": 6.0, "MidGain": 0.0, "HighGain": -6.0,
                                                            "MidFreq": 750.0, "Level": 0.0}), snapshot=0)
    p = c.patch.modules["EQ"].params
    bands = [v for k, v in p.items() if k not in ("GAIN", "VOLUME")]
    assert bands[0] > 50 and bands[-1] < 50


def test_low_high_cut_folds_into_cab(hlx_path):
    c = translate(_with_eq(hlx_path, "HD2_EQLowCutHighCut", {"LowCut": 120.0, "HighCut": 5300.0, "Level": 0.0}),
                  snapshot=0)
    t = soran.tables()
    cab = c.patch.modules["CAB"].params
    assert 110 <= t["cab_low_cut_hz"][cab["LOW CUT"]] <= 130
    assert 5200 <= t["cab_high_cut_hz"][cab["HIGH CUT"]] <= 5400   # narrower than the cab's own ~6 kHz
    assert any(r.target == "CAB: LOW/HIGH CUT" for r in c.report)


def test_drive_maps_name_real_helix_params():
    import json
    from pathlib import Path
    from stompshift import helix_map as H
    models = json.loads((Path(H.__file__).parent / "data" / "helix_models.json").read_text(encoding="utf-8"))["models"]
    for mid, (target, _real, _conf, pmap) in H.DRIVES.items():
        ids = {p[0] for p in models[mid]["p"]}
        assert set(pmap.values()) <= ids, mid
        assert set(pmap) <= set(soran.param_names("OD/FX", soran.model_index("OD/FX", target))), mid
