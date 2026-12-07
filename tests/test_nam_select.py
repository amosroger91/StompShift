from stompshift import helix_map as H
from stompshift.nam_select import from_pedal, score_name


def test_model_number_matching():
    ac15 = H.AMPS["EssexA15"]
    good, _ = score_name("Vox AC15CH Crystal Clean Normal", ac15)
    other, _ = score_name("Vox AC30 Top Boost Clean", ac15)
    assert good > other > 0


def test_clean_platform_prefers_clean_capture():
    ac15 = H.AMPS["EssexA15"]
    assert score_name("Vox AC15 Clean", ac15)[0] > score_name("Vox AC15 Crunch", ac15)[0]


def test_pedal_slots_reused():
    c = from_pedal(["FNDR X", "Vox AC15CH Crystal Clean Normal", "USER AMP 03"], H.AMPS["EssexA15"])
    assert len(c) == 1 and c[0].pedal_slot == 1
