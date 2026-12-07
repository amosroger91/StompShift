"""Talk to a connected SORAN pedal through the open-stomp library (MIT/Apache, JackMechem/open-stomp-lib).

Everything here is READ-ONLY except `install_preset`, which refuses to run without an explicit
`confirm_overwrite` token naming the target slot and is only called from the CLI after the user approves.

Read-only traffic = the library's startup sync (identity, settings, 99 preset reads, user-slot info reads)
plus model read-back requests (0x58/0x10 dir 0). None of these change anything on the pedal.
"""
from __future__ import annotations

import base64
import datetime as _dt
import json
import struct
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import open_stomp
from open_stomp import Device, DeviceState, midi, pack, upload

CMD_USER_AMP = 0x58
CMD_IR_DATA = 0x10
CHUNK_BYTES = 136
UPLOAD_FLOATS = 2048


def _read_frames(cmd: int, slot: int) -> list[bytes]:
    """Same frames as open_stomp::upload::user_amp_read / user_ir_read (Rust-only in the bindings)."""
    total = UPLOAD_FLOATS * 4
    ir_slot, amp_slot = (slot, 0) if cmd == CMD_IR_DATA else (0, slot)
    out = []
    for off in range(0, total, CHUNK_BYTES):
        hdr = bytes([ir_slot, amp_slot, 0, 0]) + struct.pack("<II", off, total)
        out.append(midi.frame(cmd, 0, pack.pack(hdr)))
    return out


@dataclass
class PedalSnapshot:
    product: Optional[str]
    firmware: Optional[str]
    model_id: Optional[str]
    port: Optional[str]
    presets: list  # list[Optional[open_stomp.Preset]]
    settings: Optional[object]
    user_amps: list
    user_irs: list
    amp_data: dict = field(default_factory=dict)  # slot -> list[float]
    ir_data: dict = field(default_factory=dict)
    amp_factor: dict = field(default_factory=dict)
    active: Optional[int] = None


class Pedal:
    """Context manager around open_stomp.Device that waits for the startup sync."""

    def __init__(self, sync: bool = True, timeout: float = 60.0, log=print):
        self.state = DeviceState()
        self.dev = Device(sync=sync, bluetooth=False, reply_timeout=1.5)
        self.timeout = timeout
        self.log = log
        self.port: Optional[str] = None
        self.amp_factor: dict[int, float] = {}
        self._sync_wanted = sync

    def __enter__(self) -> "Pedal":
        return self

    def __exit__(self, *exc) -> None:
        self.dev.close()

    # -- event pump -------------------------------------------------------------------------------
    def _handle(self, u) -> None:
        if u.kind == "status":
            self.port = u.port
        if u.kind == "info" and u.error:
            self.log(f"!! {u.text}")
        if u.kind == "message" and u.bytes:
            m = midi.Msg.parse(u.bytes)
            if m.cmd == CMD_USER_AMP and m.payload:
                info = upload.UserAmpInfo.parse(m.payload)
                if info is not None:
                    self.amp_factor[info.slot] = info.factor
        self.state.feed(u)

    def wait_connected(self) -> bool:
        t0 = time.time()
        while time.time() - t0 < 15:
            u = self.dev.recv(timeout=0.5)
            if u is None:
                continue
            self._handle(u)
            if u.kind == "status" and u.status == "connected":
                return True
        return False

    def wait_synced(self) -> bool:
        """Block until the library reports the startup sync finished (sync total 0 and firmware known)."""
        t0 = time.time()
        while time.time() - t0 < self.timeout:
            u = self.dev.recv(timeout=0.5)
            if u is None:
                continue
            self._handle(u)
            if u.kind == "sync" and u.total == 0 and self.state.firmware:
                # let trailing replies land
                self.pump(1.0)
                return True
        return False

    def pump(self, seconds: float) -> None:
        t0 = time.time()
        while time.time() - t0 < seconds:
            u = self.dev.recv(timeout=0.1)
            if u is not None:
                self._handle(u)

    def read_slot_data(self, cmd: int, slot: int, timeout: float = 10.0) -> Optional[list[float]]:
        """Read a user AMP (0x58) or IR (0x10) slot's 2048 floats back. Read-only."""
        ra = upload.Reassembler()
        self.dev.write(_read_frames(cmd, slot))
        t0 = time.time()
        while time.time() - t0 < timeout:
            u = self.dev.recv(timeout=0.3)
            if u is None:
                continue
            self._handle(u)
            if u.kind != "message" or not u.bytes:
                continue
            m = midi.Msg.parse(u.bytes)
            if m.cmd != cmd or m.dir != 2 or not m.payload:
                continue
            ch = upload.Chunk.parse(m.payload)
            if ch is None or ch.sub != 0:
                continue
            got = ra.push(ch)
            if got is not None:
                return got[1]
        return None

    def snapshot(self, read_models: bool = True) -> PedalSnapshot:
        s = self.state
        snap = PedalSnapshot(
            product=s.product, firmware=s.firmware, model_id=s.model_id, port=self.port,
            presets=list(s.presets), settings=s.settings,
            user_amps=list(s.user_amps), user_irs=list(s.user_irs), active=s.current,
        )
        if read_models:
            for i in range(10):
                d = self.read_slot_data(CMD_USER_AMP, i)
                if d is not None:
                    snap.amp_data[i] = d
                d = self.read_slot_data(CMD_IR_DATA, i)
                if d is not None:
                    snap.ir_data[i] = d
        snap.amp_factor = dict(self.amp_factor)
        return snap


def _b64_floats(data) -> str:
    return base64.b64encode(struct.pack(f"<{len(data)}f", *data)).decode()


def slot_in_use(name: Optional[str]) -> bool:
    """Open Stomp Manager's rule: default names (USER AMP 03 / USER IR 03) and empty slots are unused."""
    if not name or not name.strip() or set(name.strip()) <= {"-"}:
        return False
    n = name.strip().upper()
    return not (n.startswith("USER AMP") or n.startswith("USER IR"))


def snapshot_to_ospreset(snap: PedalSnapshot, include_unused_models: bool = True) -> dict:
    """Whole-pedal backup in Open Stomp Manager's `.ospreset` v1 format (restorable with that app)."""
    presets = []
    for i, p in enumerate(snap.presets):
        if p is None:
            continue
        presets.append({"index": i, "name": p.name, "record": p.to_raw().hex()})
    models = []
    for kind, names, data in (("amp", snap.user_amps, snap.amp_data), ("ir", snap.user_irs, snap.ir_data)):
        for slot in range(10):
            name = names[slot] if slot < len(names) else None
            if slot not in data or (not include_unused_models and not slot_in_use(name)):
                continue
            models.append({
                "kind": kind, "slot": slot, "name": name or "",
                "converted": {"data": _b64_floats(data[slot]),
                              "factor": float(snap.amp_factor.get(slot, 1.0)) if kind == "amp" else 1.0},
            })
    return {
        "format": "open-stomp-presets",
        "version": 1,
        "createdBy": "stompshift 0.1 (open-stomp-lib 0.7.1)",
        "created": _dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "device": {"product": snap.product, "firmware": snap.firmware},
        "presets": presets,
        "models": models,
        "settings": snap.settings.to_packed().hex() if snap.settings is not None else None,
    }


def backup(out_dir: Path, read_models: bool = True, log=print) -> Path:
    """Read everything from the pedal (read-only) and write a timestamped backup folder."""
    out_dir.mkdir(parents=True, exist_ok=True)
    with Pedal(sync=True, log=log) as ped:
        if not ped.wait_connected():
            raise RuntimeError("pedal MIDI port not found (is the official Stomp Manager open? it locks the port)")
        log(f"connected on {ped.port}; syncing (read-only)…")
        if not ped.wait_synced():
            raise RuntimeError("startup sync did not finish")
        snap = ped.snapshot(read_models=read_models)
    n = sum(p is not None for p in snap.presets)
    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    folder = out_dir / f"soran-backup-{stamp}"
    folder.mkdir()
    osp = snapshot_to_ospreset(snap)
    (folder / f"Soran full backup {stamp}.ospreset").write_text(json.dumps(osp, indent=1))
    raw = {
        "product": snap.product, "firmware": snap.firmware, "model_id": snap.model_id, "port": snap.port,
        "active_preset": snap.active,
        "presets": {f"P{i + 1:02}": {"name": p.name, "raw": p.to_raw().hex(), "packed": p.to_packed().hex()}
                    for i, p in enumerate(snap.presets) if p is not None},
        "settings_packed": snap.settings.to_packed().hex() if snap.settings is not None else None,
        "user_amps": snap.user_amps, "user_irs": snap.user_irs,
        "amp_factor": {str(k): v for k, v in snap.amp_factor.items()},
        "amp_slots_read": sorted(snap.amp_data), "ir_slots_read": sorted(snap.ir_data),
    }
    (folder / "pedal-raw.json").write_text(json.dumps(raw, indent=1))
    log(f"backed up {n}/99 presets, {len(snap.amp_data)} amp slots, {len(snap.ir_data)} IR slots -> {folder}")
    if n != 99:
        log(f"!! only {n} presets were read; the backup is incomplete")
    return folder


def inspect(log=print) -> dict:
    """Read-only device report."""
    with Pedal(sync=True, log=log) as ped:
        if not ped.wait_connected():
            raise RuntimeError("pedal MIDI port not found")
        ped.wait_synced()
        s = ped.state
        return {
            "port": ped.port, "product": s.product, "firmware": s.firmware, "model_id": s.model_id,
            "presets_read": sum(p is not None for p in s.presets),
            "active": s.current, "user_amps": list(s.user_amps), "user_irs": list(s.user_irs),
            "preset_names": [s.preset_name(i) for i in range(99)],
            "settings": None if s.settings is None else {
                "input_trim_db": s.settings.input_trim_db, "eq": [s.settings.eq_bass, s.settings.eq_mid,
                                                                  s.settings.eq_treble]},
        }


# ------------------------------------------------------------------------------------------ install (WRITES)
class ApprovalError(RuntimeError):
    pass


def install_preset(patch: dict, target_slot: int, approved_current_name: str,
                   capture: Optional[dict] = None, converted: Optional[dict] = None,
                   approved_amp_slot_name: Optional[str] = None, backup_dir: Optional[Path] = None,
                   log=print) -> dict:
    """Write one converted preset (and, if needed, its NAM capture) to the pedal, then read both back.

    Guards (any mismatch aborts before a single byte is written):
      * `approved_current_name` must equal the name the pedal reports for `target_slot` right now, so only
        the slot the user approved (as they saw it) can be replaced;
      * a NAM upload goes only into a user AMP slot whose current name equals `approved_amp_slot_name`
        (for an empty slot that is its default name, e.g. "USER AMP 05");
      * the slot's current record is saved to `backup_dir` first.
    """
    from . import soran

    sp = soran.SoranPatch.from_dict(patch)
    errs = soran.validate(sp)
    if errs:
        raise ValueError("invalid patch: " + "; ".join(errs))
    result: dict = {"target": f"P{target_slot + 1:02}", "steps": []}
    with Pedal(sync=True, log=log) as ped:
        if not ped.wait_connected():
            raise RuntimeError("pedal not found")
        if not ped.wait_synced():
            raise RuntimeError("startup sync did not finish")
        st = ped.state
        cur = st.stored(target_slot)
        if cur is None:
            raise RuntimeError(f"P{target_slot + 1:02} was not read from the pedal")
        if cur.name.strip() != approved_current_name.strip():
            raise ApprovalError(f"P{target_slot + 1:02} is now named {cur.name!r}, approval was for "
                                f"{approved_current_name!r}: nothing written")
        upload_slot = None
        if capture and capture.get("pedal_slot") is not None:
            upload_slot = int(capture["pedal_slot"])
            on_pedal = st.user_amps[upload_slot]
            if (on_pedal or "").strip() == capture["name"][:31].strip():
                result["steps"].append(f"USER AMP {upload_slot + 1:02} already holds {on_pedal!r}: no upload")
                upload_slot = None
            elif converted is None:
                raise ApprovalError("capture needs uploading but no converted data was given")
            elif (on_pedal or "").strip() != (approved_amp_slot_name or "").strip():
                raise ApprovalError(f"USER AMP {upload_slot + 1:02} holds {on_pedal!r}, approval was for "
                                    f"{approved_amp_slot_name!r}: nothing written")
        # backup of what is about to be replaced
        if backup_dir:
            backup_dir.mkdir(parents=True, exist_ok=True)
            stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
            bk = {"slot": target_slot, "name": cur.name, "record": cur.to_raw().hex(), "time": stamp}
            if upload_slot is not None:
                old = ped.read_slot_data(CMD_USER_AMP, upload_slot)
                bk["user_amp"] = {"slot": upload_slot, "name": st.user_amps[upload_slot],
                                  "data": _b64_floats(old) if old else None}
            (backup_dir / f"before-install-P{target_slot + 1:02}-{stamp}.json").write_text(json.dumps(bk, indent=1))
            result["steps"].append(f"backed up P{target_slot + 1:02} {cur.name!r}")
        source = st.current if st.current is not None else target_slot
        # read-modify-write on the slot's own current record (unknown bytes survive)
        rec = soran.build_record(sp, cur.to_raw(), target_slot)
        result["record"] = rec.to_raw().hex()

        # 1. NAM upload
        if upload_slot is not None:
            log(f"uploading NAM capture to USER AMP {upload_slot + 1:02}…")
            ped.dev.import_user_amp(upload_slot, capture["name"][:31], converted["data"], converted["factor"])
            ped.pump(8.0)
            back = ped.read_slot_data(CMD_USER_AMP, upload_slot)
            ok = back is not None and max(abs(a - b) for a, b in zip(back, converted["data"])) < 1e-6
            result["amp_verified"] = ok
            result["steps"].append(f"USER AMP {upload_slot + 1:02} upload {'verified' if ok else 'NOT VERIFIED'}")
            if not ok:
                raise RuntimeError("NAM upload did not read back identically; preset not written")

        # 2. preset
        rec.index = target_slot
        log(f"writing preset {rec.name!r} to P{target_slot + 1:02}…")
        ped.dev.save_preset(source, rec)
        ped.pump(3.0)

    # 3. verify with a fresh connection (full re-read)
    with Pedal(sync=True, log=log) as ped:
        ped.wait_connected()
        ped.wait_synced()
        got = ped.state.stored(target_slot)
        same = got is not None and got.same_sound(rec) and got.name.strip() == rec.name.strip()
        result["preset_verified"] = bool(same)
        result["read_back"] = got.to_raw().hex() if got else None
        result["user_amps_after"] = list(ped.state.user_amps)
        result["steps"].append(f"P{target_slot + 1:02} read back {'matches' if same else 'DIFFERS'}")
    return result
