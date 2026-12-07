import json

from open_stomp import DeviceState, Module, Origin, Preset
from open_stomp.midi import host

from stompshift import hlx, soran, validate
from stompshift.library import ospreset
from stompshift.translate import translate


def test_build_record_round_trip(hlx_path, base_record):
    c = translate(hlx.parse(hlx_path), snapshot=0, name="Synthetic Worship!!")
    rec = soran.build_record(c.patch, base_record, 41)
    raw = rec.to_raw()
    assert len(raw) == 110 and raw[0] == 41 and raw[8] == 0x62
    back = Preset.from_raw(raw)
    assert back.name == "Synthetic Worshi"            # 16 ASCII chars
    assert back.module(Module.AMP).model == Module.AMP.models.index("Voxy 30HW")
    assert [m.label for m in back.chain] == c.patch.chain
    assert back.to_raw() == raw


def test_unused_modules_switched_off(hlx_path, base_record):
    p = hlx.parse(hlx_path)
    p.blocks = [b for b in p.blocks if b.category == "Amp"]
    c = translate(p, snapshot=None)
    on = Preset()
    rec = soran.build_record(c.patch, base_record, 0)
    assert not rec.module(Module.MOD).on and not rec.module(Module.DELAY).on


def test_invalid_patch_rejected(hlx_path, base_record):
    c = translate(hlx.parse(hlx_path), snapshot=0)
    c.patch.modules["DELAY"].params["TIME"] = 140
    assert soran.validate(c.patch)
    try:
        soran.build_record(c.patch, base_record, 0)
        raise AssertionError("should have raised")
    except ValueError:
        pass


def test_save_frames_carry_the_preset(hlx_path, base_record):
    c = translate(hlx.parse(hlx_path), snapshot=1, name="Lead")
    rec = soran.build_record(c.patch, base_record, 97)
    st = DeviceState()
    for f in host.save_preset(3, rec):
        st.apply(f, Origin.HOST)
    assert st.stored(97).same_sound(rec) and st.stored(97).name == "Lead"


def test_ospreset_validates(tmp_path, hlx_path, base_record):
    c = translate(hlx.parse(hlx_path), snapshot=0, name="Synthetic")
    rec = soran.build_record(c.patch, base_record, 98)
    f = tmp_path / "x.ospreset"
    f.write_text(json.dumps(ospreset(rec, c, None, None)))
    r = validate.check_ospreset(f)
    assert r["ok"], [x for x in r["checks"] if not x["ok"]]
