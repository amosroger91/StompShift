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
