"""stompshift command line.

    python -m stompshift inspect                      # read-only device report
    python -m stompshift backup                       # read-only full backup (.ospreset + raw JSON)
    python -m stompshift parse FILE.hlx               # show the Helix chain and snapshots
    python -m stompshift captures FILE.hlx            # NAM capture candidates for its amp
    python -m stompshift convert FILE.hlx --song "So Will I" --artist "Hillsong UNITED" [--snapshot 1]
                                    [--capture N | --capture-file PATH | --no-capture] [--slot 99] [--amp-slot 5]
    python -m stompshift library                      # list converted presets
    python -m stompshift show SLUG                    # print a preset's report
    python -m stompshift install SLUG --slot 99 --approve-name "Boutique Bass" [--approve-amp-slot "USER AMP 05"]
    python -m stompshift serve                        # local web UI on http://127.0.0.1:8765
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Optional

from . import hlx, library, nam_select
from .helix_map import AMPS, amp_key

DOWNLOAD_FOLDERS = [Path.home() / "Downloads", library.ROOT / "samples" / "nam", library.DEFAULT_LIBRARY]


def load_config() -> dict:
    p = Path(__file__).resolve().parents[1] / "config.json"
    return json.loads(p.read_text()) if p.exists() else {}


def amp_of(path: str, snapshot):
    p = hlx.parse(path)
    for b in p.blocks:
        k = amp_key(b.model)
        if k and k in AMPS:
            return b, AMPS[k]
    return None, None


def gain_target(path: str, snapshot: Optional[int] = 0):
    """Heuristic gain target of the preset's amp (see gain.py), or None."""
    from . import gain, translate
    p = hlx.parse(path)
    snap = snapshot if p.snapshots else None
    conv = translate.translate(p, snapshot=snap)
    ps = p.with_snapshot(snap) if snap is not None else p
    name = next((s.name for s in p.snapshots if s.index == snap), None)
    return gain.target_gain(ps, conv.amp_block, conv.amp_info, name)


def find_candidates(path: str, online: bool = True, snapshot: Optional[int] = 0):
    b, info = amp_of(path, None)
    if info is None:
        return None, None, [], ["no mappable amp in this preset"]
    target = gain_target(path, snapshot)
    c, msgs = nam_select.candidates(info, library.pedal_user_amps(), DOWNLOAD_FOLDERS, load_config(), online,
                                    target=target)
    if target:
        msgs.insert(0, f"target gain (heuristic): {target.label} {target.value:.2f} - {'; '.join(target.reasons)}")
    return b, info, c, msgs


def _validate(slug: str) -> bool:
    from . import validate
    e = library.Library().get(slug)
    r = validate.check_ospreset(library.DEFAULT_LIBRARY / slug / e["ospreset"], library.pedal_user_amps())
    bad = [c for c in r["checks"] if not c["ok"]]
    print(f"software validation: {len(r['checks']) - len(bad)}/{len(r['checks'])} checks passed"
          + "".join(f"\n  FAIL {c['check']}: {c['detail']}" for c in bad))
    e["validation"] = r
    library.Library().save(e)
    return r["ok"]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="stompshift", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("inspect")
    b = sub.add_parser("backup")
    b.add_argument("--no-models", action="store_true")
    p = sub.add_parser("parse")
    p.add_argument("file")
    c = sub.add_parser("captures")
    c.add_argument("file")
    c.add_argument("--offline", action="store_true")
    c.add_argument("--snapshot", type=int, default=1, help="1-based snapshot used for the gain target")
    v = sub.add_parser("convert")
    v.add_argument("file")
    v.add_argument("--song", required=True)
    v.add_argument("--artist", default="")
    v.add_argument("--name", help="preset name on the pedal (16 chars)")
    v.add_argument("--snapshot", type=int, default=1, help="1-based snapshot (0 = stored block states)")
    v.add_argument("--capture", type=int, help="pick candidate N from `captures`")
    v.add_argument("--capture-file")
    v.add_argument("--no-capture", action="store_true", help="use the stock SORAN amp model")
    v.add_argument("--slot", type=int, default=99, help="intended pedal slot 1-99 (only stored in the file)")
    v.add_argument("--amp-slot", type=int, help="USER AMP slot 1-10 to upload a new capture into")
    v.add_argument("--volume", type=int, default=80)
    v.add_argument("--offline", action="store_true")
    va = sub.add_parser("validate")
    va.add_argument("slug")
    sub.add_parser("library")
    s = sub.add_parser("show")
    s.add_argument("slug")
    i = sub.add_parser("install")
    i.add_argument("slug")
    i.add_argument("--slot", type=int, required=True, help="pedal slot 1-99")
    i.add_argument("--approve-name", required=True, help="the slot's CURRENT name, as approved by the user")
    i.add_argument("--approve-amp-slot", help="current name of the USER AMP slot to upload into")
    sv = sub.add_parser("serve")
    sv.add_argument("--port", type=int, default=8765)
    a = ap.parse_args(argv)

    if a.cmd == "inspect":
        from . import device_io
        print(json.dumps(device_io.inspect(), indent=1))
    elif a.cmd == "backup":
        from . import device_io
        device_io.backup(library.DEFAULT_BACKUPS, read_models=not a.no_models)
    elif a.cmd == "parse":
        print(hlx.summary(hlx.parse(a.file)))
    elif a.cmd == "captures":
        blk, info, cands, msgs = find_candidates(a.file, online=not a.offline,
                                                 snapshot=None if a.snapshot == 0 else a.snapshot - 1)
        if info:
            print(f"Helix {blk.name} -> {info.real} (stock SORAN: {info.soran_amp})")
        for m in msgs:
            print(m)
        for n, cd in enumerate(cands, 1):
            g = f" [{cd.gain['class']} {cd.gain['value']:.2f} {cd.gain['source']}]" if cd.gain else ""
            print(f"  [{n}] {cd.score:5.1f}  {cd.name}{g}  — {cd.source} {cd.detail}  ({'; '.join(cd.reasons)})")
    elif a.cmd == "convert":
        cap = None
        user_amps = library.pedal_user_amps()
        free = library.free_amp_slots(user_amps)
        upload_slot = (a.amp_slot - 1) if a.amp_slot else (free[0] if free else None)
        if a.capture_file:
            ok, why = nam_select.check_supported(a.capture_file)
            if not ok:
                print(f"capture rejected: {why}")
                return 2
            cap = nam_select.Candidate(Path(a.capture_file).stem, "local file", 0, path=a.capture_file).to_capture(upload_slot)
        elif not a.no_capture:
            blk, info, cands, msgs = find_candidates(a.file, online=not a.offline)
            for m in msgs:
                print(m)
            if cands:
                pick = cands[(a.capture or 1) - 1]
                if pick.source == "TONE3000":
                    models = nam_select.tone3000_models(pick.tone_id, load_config())
                    if not models:
                        print("that TONE3000 tone has no downloadable models")
                        return 2
                    f = nam_select.download(models[0], library.DEFAULT_LIBRARY / "_downloads", load_config())
                    pick.path = str(f)
                if pick.source == "pedal slot" and not pick.path:
                    twin = next((c for c in cands if c.source == "local file" and c.name.strip() == pick.name.strip()), None)
                    if twin:
                        pick.path = twin.path   # keep the original file with the preset (portability)
                cap = pick.to_capture(upload_slot)
                print(f"capture: {cap.name} ({cap.source}) -> USER AMP {cap.pedal_slot + 1:02}")
        snap = None if a.snapshot == 0 else a.snapshot - 1
        e = library.Library().convert(a.file, a.song, a.artist, snapshot=snap, capture=cap,
                                      target_slot=a.slot - 1, preset_name=a.name, volume=a.volume)
        print(f"saved {e['slug']}: {library.DEFAULT_LIBRARY / e['slug'] / e['ospreset']}")
        _validate(e["slug"])
        print((library.DEFAULT_LIBRARY / e["slug"] / "report.md").read_text(encoding="utf-8"))
    elif a.cmd == "validate":
        return 0 if _validate(a.slug) else 1
    elif a.cmd == "library":
        for e in library.Library().index():
            print(f"{e['slug']:40} {e['song']} — {e['artist']}  [{e['status']}]  {e['preset_name']}")
    elif a.cmd == "show":
        print((library.DEFAULT_LIBRARY / a.slug / "report.md").read_text(encoding="utf-8"))
    elif a.cmd == "install":
        from . import device_io
        lib = library.Library()
        e = lib.get(a.slug)
        d = library.DEFAULT_LIBRARY / a.slug
        conv = None
        cap = e["conversion"].get("capture")
        if cap and cap.get("path"):
            cache = d / "capture" / (Path(cap["path"]).stem + ".converted.json")
            conv = json.loads(cache.read_text()) if cache.exists() else None
        r = device_io.install_preset(e["conversion"]["patch"], a.slot - 1, a.approve_name, capture=cap, converted=conv,
                                     approved_amp_slot_name=a.approve_amp_slot,
                                     backup_dir=library.DEFAULT_BACKUPS / "before-install")
        e["install_history"].append({"slot": a.slot, **{k: v for k, v in r.items() if k not in ("read_back", "record")}})
        e["status"] = "installed" if r.get("preset_verified") else "install-unverified"
        lib.save(e)
        print(json.dumps({k: v for k, v in r.items() if k not in ("read_back", "record")}, indent=1))
    elif a.cmd == "serve":
        from . import web
        web.serve(a.port)
    return 0


if __name__ == "__main__":
    sys.exit(main())
