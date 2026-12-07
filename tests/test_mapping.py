"""The mapping tables may only name real models/parameters on both sides."""
from open_stomp import Module

from stompshift import helix_map as H
from stompshift.hlx import model_db


def test_every_helix_guitar_amp_is_mapped():
    db = model_db()["models"]
    amps = [k[len("HD2_Amp"):] for k, v in db.items() if v.get("c") == "Amp" and v.get("s") == "Guitar"]
    assert amps and not [a for a in amps if a not in H.AMPS]


def test_amp_targets_exist():
    db = model_db()["models"]
    for k, a in H.AMPS.items():
        assert "HD2_Amp" + k in db, k
        assert a.soran_amp in Module.AMP.models, a.soran_amp
        assert a.soran_cab in Module.CAB.models, a.soran_cab
        assert a.confidence in ("high", "medium", "low")


def test_drive_and_comp_params_exist():
    db = model_db()["models"]
    od = Module.OD_FX.models
    for k, (target, _, _, pmap) in H.DRIVES.items():
        hp = [p[0] for p in db[k]["p"]]
        sp = [d.name for d in Module.OD_FX.params(od.index(target))]
        for s, h in pmap.items():
            assert h in hp, (k, h)
            assert s in sp, (k, s)
    for k, (target, _, _) in H.COMPRESSORS.items():
        assert k in db and target in od


def test_keyword_tables_target_real_models():
    for table, models in ((H.MOD_KEYWORDS, Module.MOD.models), (H.DELAY_KEYWORDS, Module.DELAY.models),
                          (H.REVERB_KEYWORDS, Module.REVERB.models), (H.CAB_KEYWORDS, Module.CAB.models)):
        for _, t in table:
            assert t in models, t
    mics = Module.CAB.params(0)[0].choices
    assert set(H.LEGACY_MIC.values()) <= set(mics)
