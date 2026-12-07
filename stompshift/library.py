"""Local preset library: one folder per converted song preset.

    <library>/index.json
    <library>/<slug>/entry.json         song, artist, settings, capture, mapping report, install history
    <library>/<slug>/source.hlx         the original Helix preset (copy)
    <library>/<slug>/<Name>.ospreset    importable in Open Stomp Manager (Import…), or installed with `install`
    <library>/<slug>/report.md          human-readable compatibility report
    <library>/<slug>/capture/…          the NAM file used (local copy; never redistributed)
"""
from __future__ import annotations

import base64
import datetime as _dt
import json
import re
import shutil
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from . import hlx, soran
from .translate import Capture, Conversion, translate

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_LIBRARY = ROOT / "presets" / "soran-library"
DEFAULT_BACKUPS = ROOT / "backups" / "soran"


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-") or "preset"


def latest_backup(backups: Path = DEFAULT_BACKUPS) -> Optional[Path]:
    dirs = sorted(p for p in backups.glob("soran-backup-*") if (p / "pedal-raw.json").exists())
    return dirs[-1] if dirs else None


def base_record(slot: int, backups: Path = DEFAULT_BACKUPS) -> tuple[bytes, str]:
    """The 110-byte record of `slot` from the newest pedal backup (records are never built from scratch)."""
    b = latest_backup(backups)
    if b is None:
        raise FileNotFoundError("no pedal backup found: run `stompshift backup` first")
    raw = json.loads((b / "pedal-raw.json").read_text())
    key = f"P{slot + 1:02}"
    return bytes.fromhex(raw["presets"][key]["raw"]), f"{b.name}:{key}"


def pedal_user_amps(backups: Path = DEFAULT_BACKUPS) -> list[Optional[str]]:
    b = latest_backup(backups)
    if b is None:
        return [None] * 10
    return json.loads((b / "pedal-raw.json").read_text()).get("user_amps") or [None] * 10


def free_amp_slots(user_amps: list[Optional[str]]) -> list[int]:
    return [i for i, n in enumerate(user_amps) if not n or n.strip().upper().startswith("USER AMP")]


def _b64f(data) -> str:
    return base64.b64encode(struct.pack(f"<{len(data)}f", *data)).decode()


def convert_capture(path: str) -> dict:
    """Run open-stomp's optimised NAM conversion (about a minute). Returns {'data': [...2048], 'factor': f}."""
    from open_stomp import nam
    c = nam.convert(path, measure="optimised", normalise=True)
    return {"data": list(c.data), "factor": float(c.factor)}


def ospreset(rec, conv: Conversion, converted: Optional[dict], capture_path: Optional[str]) -> dict:
    models = []
    cap = conv.capture
    if cap is not None and cap.pedal_slot is not None and (converted or capture_path):
        m = {"kind": "amp", "slot": cap.pedal_slot, "name": cap.name[:31]}
        if capture_path:
            m["source"] = {"fileName": Path(capture_path).name,
                           "data": base64.b64encode(Path(capture_path).read_bytes()).decode(),
                           "optimised": True, "normalise": True}
        if converted:
            m["converted"] = {"data": _b64f(converted["data"]), "factor": converted["factor"]}
        models.append(m)
    elif cap is not None and cap.pedal_slot is not None:
        models.append({"kind": "amp", "slot": cap.pedal_slot, "name": cap.name[:31]})   # by name only
    return {
        "format": "open-stomp-presets", "version": 1, "createdBy": "stompshift 0.1",
        "created": _dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "device": {"product": "JME STOMPBOX", "firmware": None},
        "presets": [{"index": rec.index, "name": rec.name, "record": rec.to_raw().hex()}],
        "models": models,
    }


def report_md(entry: dict, conv: Conversion, rec_lines: list[str]) -> str:
    L = [f"# {entry['song']} — {entry.get('artist') or ''}".rstrip(" —"), "",
         f"Source: `{entry['source_file']}` ({entry['helix']['device']}, author {entry['helix'].get('author') or '?'})",
         f"Snapshot: {conv.snapshot + 1 if conv.snapshot is not None else 'stored block states'}  ·  "
         f"tempo {entry['helix'].get('tempo')} BPM", ""]
    if conv.amp_info:
        L += [f"**Amp:** Helix {conv.amp_block.name} → based on the **{conv.amp_info.real}** → SORAN stock "
              f"{conv.amp_info.soran_amp} (confidence {conv.amp_info.confidence})"]
    g = entry.get("gain") or {}
    if g.get("target"):
        t = g["target"]
        L += [f"**Target gain (heuristic):** {t['class']} {t['value']:.2f} — {'; '.join(t['reasons'])}"]
    if conv.capture:
        c = conv.capture
        L += [f"**NAM capture:** {c.name} ({c.source}{', ' + c.creator if c.creator else ''}"
              f"{', license ' + c.license if c.license else ''}) → USER AMP {c.pedal_slot + 1:02}"]
        if g.get("capture"):
            cg = g["capture"]
            L += [f"**Capture gain:** {cg['class']} {cg['value']:.2f} ({cg['source']}) — {'; '.join(cg['reasons'])}"]
    L += ["", "## SORAN preset", "", "```", *rec_lines, "```", "", "## Block mapping", "",
          "| Helix block | Result | SORAN | Notes |", "|---|---|---|---|"]
    for r in conv.report:
        L.append(f"| {r.helix} | {r.status} | {r.target or '—'} | {'<br>'.join(r.notes)} |")
    if conv.unverified_units or conv.warnings:
        L += ["", "## Warnings", ""] + [f"- {w}" for w in conv.warnings] + \
             [f"- UNVERIFIED: {u}" for u in conv.unverified_units]
    L += ["", "_Generated by stompshift. Values marked approximate were translated by the closest SORAN control; "
          "listen and adjust._"]
    return "\n".join(L) + "\n"


@dataclass
class Library:
    root: Path = DEFAULT_LIBRARY

    def index(self) -> list[dict]:
        out = []
        for e in sorted(self.root.glob("*/entry.json")):
            d = json.loads(e.read_text(encoding="utf-8"))
            out.append({k: d.get(k) for k in ("slug", "song", "artist", "preset_name", "created", "status",
                                              "target_slot", "capture_name")})
        return out

    def get(self, slug: str) -> dict:
        return json.loads((self.root / slug / "entry.json").read_text(encoding="utf-8"))

    def save(self, entry: dict) -> None:
        (self.root / entry["slug"] / "entry.json").write_text(json.dumps(entry, indent=1), encoding="utf-8")
        (self.root / "index.json").write_text(json.dumps(self.index(), indent=1), encoding="utf-8")

    def convert(self, hlx_path: str, song: str, artist: str = "", snapshot: Optional[int] = 0,
                capture: Optional[Capture] = None, target_slot: int = 98, preset_name: Optional[str] = None,
                volume: int = 80, run_nam_conversion: bool = True, slug: Optional[str] = None, log=print) -> dict:
        hp = hlx.parse(hlx_path)
        name = preset_name or song
        conv = translate(hp, snapshot=snapshot, capture=capture, name=name, volume=volume)
        base, base_src = base_record(target_slot)
        rec = soran.build_record(conv.patch, base, target_slot)
        slug = slug or slugify(f"{song}-{artist}" if artist else song)
        if snapshot not in (None, 0) and not slug.endswith(f"-s{snapshot + 1}"):
            slug += f"-s{snapshot + 1}"
        d = self.root / slug
        d.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(hlx_path, d / "source.hlx")
        converted = None
        cap_path = None
        if capture and capture.path:
            (d / "capture").mkdir(exist_ok=True)
            cap_path = str(d / "capture" / Path(capture.path).name)
            if Path(capture.path).resolve() != Path(cap_path).resolve():
                shutil.copyfile(capture.path, cap_path)
            cache = d / "capture" / (Path(capture.path).stem + ".converted.json")
            if cache.exists():
                converted = json.loads(cache.read_text())
            elif capture.source == "pedal slot":
                log("capture already on the pedal: its file is kept with the preset, no conversion needed")
            elif run_nam_conversion:
                log(f"converting NAM capture {Path(capture.path).name} for the pedal (about a minute)…")
                converted = convert_capture(capture.path)
                cache.write_text(json.dumps(converted))
        osp = ospreset(rec, conv, converted, cap_path)
        from . import gain as G
        ps = hp.with_snapshot(snapshot) if (hp.snapshots and snapshot is not None) else hp
        sname = next((s.name for s in hp.snapshots if s.index == snapshot), None)
        tgt = G.target_gain(ps, conv.amp_block, conv.amp_info, sname)
        cap_gain = None
        if cap_path:
            try:
                cap_gain = G.measure_capture(cap_path)
            except Exception:  # noqa: BLE001
                cap_gain = None
        fname = f"{re.sub(r'[^A-Za-z0-9 _.-]+', '_', rec.name)}.ospreset"
        (d / fname).write_text(json.dumps(osp, indent=1), encoding="utf-8")
        entry = {
            "slug": slug, "song": song, "artist": artist, "preset_name": rec.name,
            "created": _dt.datetime.now().astimezone().isoformat(timespec="seconds"),
            "status": "converted", "source_file": Path(hlx_path).name, "source_path": str(Path(hlx_path).resolve()),
            "helix": {"name": hp.name, "author": hp.author, "device": hp.device, "firmware": hp.firmware,
                      "tempo": hp.tempo, "snapshots": [s.name for s in hp.snapshots]},
            "settings": {"snapshot": snapshot, "target_slot": target_slot, "volume": volume,
                         "base_record": base_src, "nam_measure": "optimised", "nam_normalise": True},
            "target_slot": target_slot,
            "capture_name": capture.name if capture else None,
            "conversion": conv.to_dict(),
            "record_hex": rec.to_raw().hex(),
            "ospreset": fname,
            "nam_converted": converted is not None,
            "gain": {"target": tgt.to_dict() if tgt else None, "capture": cap_gain.to_dict() if cap_gain else None,
                     "note": "heuristic (gain.py): voicing x Drive for the preset, sine THD for the capture"},
            "install_history": [],
        }
        rec_lines = soran.describe_record(rec)
        (d / "report.md").write_text(report_md(entry, conv, rec_lines), encoding="utf-8")
        self.save(entry)
        return entry
