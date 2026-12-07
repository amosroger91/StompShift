import math

from stompshift import gain, hlx, translate


def test_thd_anchors_and_classes():
    assert gain.thd_to_gain(0.0001) == 0.0
    assert abs(gain.thd_to_gain(0.02) - 0.25) < 1e-12
    assert abs(gain.thd_to_gain(0.25) - 0.62) < 1e-12
    assert gain.thd_to_gain(5.0) == 1.0
    vals = [gain.thd_to_gain(t) for t in (0.001, 0.005, 0.02, 0.06, 0.2, 0.5, 1.0)]
    assert vals == sorted(vals)
    assert gain.gain_class(0.1) == "clean" and gain.gain_class(0.3) == "edge of breakup"
    assert gain.gain_class(0.6) == "crunch" and gain.gain_class(0.8) == "high gain" and gain.gain_class(0.95) == "saturated"


def test_thd_measurement():
    clean = gain.sine(0.3)[gain.N_SETTLE:]
    assert gain.thd_of(clean) < 1e-6
    clipped = [math.tanh(5 * v) for v in clean]
    assert 0.1 < gain.thd_of(clipped) < 0.5


def test_voicing_orders_amps():
    assert gain.voicing("Fender Twin Reverb (Normal)", True)[1] < gain.voicing("Vox AC15", True)[1]
    assert gain.voicing("Vox AC15", True)[1] < gain.voicing("Marshall JCM800", False)[1]
    assert gain.voicing("Mesa/Boogie Dual Rectifier", False)[0] > gain.voicing("Vox AC15", True)[0]


def test_target_on_synthetic(hlx_path):
    p = hlx.parse(hlx_path)
    c = translate.translate(p, snapshot=0)
    t = gain.target_gain(p.with_snapshot(0), c.amp_block, c.amp_info, p.snapshots[0].name)
    assert t is not None and 0 <= t.value <= 1 and t.source == "hlx" and t.reasons


def test_match_bonus_prefers_closer():
    t = gain.GainEstimate(0.35, "edge of breakup", "hlx")
    near = gain.GainEstimate(0.37, "edge of breakup", "measured")
    far = gain.GainEstimate(0.74, "crunch", "measured")
    assert gain.match_bonus(t, near)[0] > gain.match_bonus(t, far)[0]
    guess = gain.estimate_from_text("Crunch TB")
    assert guess.source == "name" and guess.label == "crunch"
    assert gain.estimate_from_text("Something").source == "unknown"
    assert gain.match_bonus(t, gain.estimate_from_text("Something"))[0] == 0.0
