"""Build the static site (web/site/) for GitHub Pages.

1. Export the shared data the JS reads, from the same sources the Python tool uses:
   - data/catalog.json      SORAN models/params (open_stomp.catalog, verified on hardware by open-stomp-lib)
   - data/helix_map.json    Helix -> real gear -> SORAN tables + gain-matching tables (stompshift)
   - data/helix_models.json, soran_tables.json, soran_calibration.json (copied)
2. Build the NAM WebAssembly module (web/wasm, needs Rust + the wasm32-unknown-unknown target) unless --no-wasm.
3. Write web/test/vectors.json: Python results on the test presets, which test/crosscheck.mjs compares
   against the JS port (run `node web/test/crosscheck.mjs`).

Usage:  python web/build.py [--no-wasm] [--toolchain stable-x86_64-pc-windows-gnu] [--vectors-from DIR ...]
"""
from __future__ import annotations

import argparse
import dataclasses
import json
import shutil
import subprocess
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent
PKG_ROOT = WEB.parent
sys.path.insert(0, str(PKG_ROOT))

from open_stomp import Module, Preset  # noqa: E402

from stompshift import gain, helix_map as H  # noqa: E402
from stompshift import nam_select as NS  # noqa: E402

SITE = WEB / "site"
DATA_OUT = SITE / "data"
DATA_IN = PKG_ROOT / "stompshift" / "data"


def export_catalog() -> dict:
    mods = []
    for m in Module.EFFECTS:
        first, n = m.param_ccs
        models = list(m.models)
        mods.append({
            "label": m.label, "index": m.index, "head_cc": m.head_cc, "param_cc": first, "param_bytes": n,
            "models": models,
            "params": [[{"name": d.name, "slot": d.slot, "kind": d.kind, "choices": list(d.choices or [])}
                        for d in m.params(i)] for i in range(len(models))],
        })
    return {"source": "open_stomp.catalog (open-stomp-lib 0.7.1, MIT OR Apache-2.0)", "modules": mods,
            "default_chain": [6, 0, 1, 2, 7, 3, 4, 5], "user_base": 30}


def export_helix_map() -> dict:
    return {
        "source": "stompshift helix_map.py / gain.py",
        "amps": {k: dataclasses.asdict(v) for k, v in H.AMPS.items()},
        "cab_keywords": H.CAB_KEYWORDS, "legacy_mic": {str(k): v for k, v in H.LEGACY_MIC.items()},
        "drives": {k: {"target": t, "real": r, "confidence": c, "params": p} for k, (t, r, c, p) in H.DRIVES.items()},
        "compressors": {k: {"target": t, "real": r, "confidence": c} for k, (t, r, c) in H.COMPRESSORS.items()},
        "mod_keywords": H.MOD_KEYWORDS, "delay_keywords": H.DELAY_KEYWORDS, "reverb_keywords": H.REVERB_KEYWORDS,
        "names": {"brands": sorted(NS.BRANDS), "generic": sorted(NS.GENERIC), "channel": sorted(NS.CHANNEL)},
        "gain": {
            "classes": gain.CLASSES, "thd_points": gain.THD_POINTS, "levels": gain.LEVELS,
            "level_weights": gain.LEVEL_WEIGHTS, "sr": gain.SR, "f0": gain.F0, "n_settle": gain.N_SETTLE,
            "n_meas": gain.N_MEAS, "voicing": gain.VOICING, "clean_default": gain.CLEAN_DEFAULT,
            "dirty_default": gain.DIRTY_DEFAULT, "drive_push": gain.DRIVE_PUSH,
            "drive_push_default": gain.DRIVE_PUSH_DEFAULT, "name_hints": gain.NAME_HINTS, "tone_type": gain.TONE_TYPE,
        },
    }


def build_wasm(toolchain: str = "") -> None:
    crate = WEB / "wasm"
    subprocess.run([sys.executable, str(crate / "sync_nam.py")], check=True)
    target = PKG_ROOT / ".build" / "wasm"
    cmd = ["cargo"] + ([f"+{toolchain}"] if toolchain else []) + ["build", "--release", "--target", "wasm32-unknown-unknown", "--target-dir", str(target)]
    subprocess.run(cmd, cwd=crate, check=True)
    shutil.copyfile(target / "wasm32-unknown-unknown" / "release" / "soran_nam_wasm.wasm", SITE / "nam.wasm")


def test_base_record() -> bytes:
    """The synthetic base record the tests use (open-stomp default record, byte 8 = 0x62, default chain)."""
    raw = bytearray(Preset().to_raw())
    raw[8] = 0x62
    raw[82:90] = bytes([6, 0, 1, 2, 7, 3, 4, 5])
    return bytes(raw)


def export_vectors(folders: list[Path]) -> None:
    from stompshift import hlx, soran, translate
    from stompshift.translate import Capture
    base = test_base_record()
    files = [PKG_ROOT / "tests" / "data" / "synthetic_worship.hlx"]
    for f in folders:
        files += sorted(Path(f).glob("*.hlx"))
    cases = []
    for f in files:
        p = hlx.parse(f)
        snaps = [s.index for s in p.snapshots] or [None]
        for s in snaps:
            for cap in (None, Capture("Test Capture", "pedal slot", pedal_slot=3)):
                c = translate.translate(p, snapshot=s, capture=cap)
                rec = soran.build_record(c.patch, base, 98)
                ps = p.with_snapshot(s) if s is not None else p
                sname = next((x.name for x in p.snapshots if x.index == s), None)
                t = gain.target_gain(ps, c.amp_block, c.amp_info, sname)
                cases.append({"file": f.name, "snapshot": s, "capture": cap is not None,
                              "conversion": c.to_dict(), "record": rec.to_raw().hex(),
                              "target_gain": t.to_dict() if t else None})
    # local test files stay local: vectors from --vectors-from folders are written outside the site
    out = PKG_ROOT / ".build" / "vectors.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    import math
    thd = []
    for drive in (0.5, 2.0, 5.0, 20.0):
        y = [math.tanh(drive * v) for v in gain.sine(0.3)[gain.N_SETTLE:]]
        t = gain.thd_of(y)
        thd.append({"drive": drive, "thd": t, "gain": gain.thd_to_gain(t)})
    # capture-name scoring on the accuracy test's name pools, every amp (JS must give the same scores)
    names = []
    try:
        sys.path.insert(0, str(PKG_ROOT / "tests"))
        import accuracy
        pool = sorted({n for ns in list(accuracy.POOL.values()) + list(accuracy.HOLDOUT.values()) for n in ns})
        for key, info in H.AMPS.items():
            for n in pool:
                sc, rs = NS.score_name(n, info)
                names.append({"amp": key, "name": n, "score": sc, "reasons": rs})
    except ImportError:
        pass
    out.write_text(json.dumps({"base_record": base.hex(), "cases": cases, "thd": thd, "names": names}, indent=0),
                   encoding="utf-8")
    print(f"wrote {len(cases)} cases to {out}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-wasm", action="store_true")
    ap.add_argument("--toolchain", default="", help="rustup toolchain, e.g. stable-x86_64-pc-windows-gnu on Windows without MSVC")
    ap.add_argument("--vectors-from", nargs="*", default=[])
    a = ap.parse_args()
    DATA_OUT.mkdir(parents=True, exist_ok=True)
    (DATA_OUT / "catalog.json").write_text(json.dumps(export_catalog()), encoding="utf-8")
    (DATA_OUT / "helix_map.json").write_text(json.dumps(export_helix_map()), encoding="utf-8")
    for n in ("helix_models.json", "soran_tables.json", "soran_calibration.json"):
        shutil.copyfile(DATA_IN / n, DATA_OUT / n)
    print("data exported to", DATA_OUT)
    if not a.no_wasm:
        build_wasm(a.toolchain)
        print("nam.wasm built")
    export_vectors([Path(f) for f in a.vectors_from])


if __name__ == "__main__":
    main()
