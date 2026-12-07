"""Objective checks on real Helix / HX presets written by other people.

Run:  python tests/real_presets.py <folder-with-.hlx-files> [...] [-v]

The presets are not part of this repository (they belong to their authors); point this at any folder of
.hlx files. Three results:

1. Coverage: every preset parses, and every amp block is a known Helix amp with a real-amp mapping.
2. Conversion: every preset x snapshot converts, the 110-byte pedal record round-trips through open-stomp and
   passes the pedal's fixed-byte check, and how many Helix blocks had to be left out.
3. Snapshot labels: preset authors name snapshots "CLEAN", "LEAD", "OD", "FUZZ" ... Those names are ground
   truth written by someone else. Within one preset, a snapshot labelled clean should get a lower gain target
   than one labelled dirty. The gain target is computed WITHOUT the snapshot name (the name nudge is switched
   off), so the label cannot leak into the prediction. Pairs whose amp, drive and pedal settings are identical
   (the author changed only delay, volume, etc.) are counted as ties, not as right or wrong.
"""
from __future__ import annotations

import collections
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from open_stomp import Preset  # noqa: E402

from stompshift import gain as G  # noqa: E402
from stompshift import helix_map as H  # noqa: E402
from stompshift import hlx, soran, translate  # noqa: E402

LOW = {"clean", "cln", "clnchorus", "cleanecho", "clean1", "clean2"}
HIGH = {"lead", "solo", "od", "drive", "dirt", "dirty", "fuzz", "boost", "boosted", "push", "pushed", "overdrive",
        "overdriven", "dist", "distortion", "gain", "heavy", "hi", "high", "rock"}
MID = {"rhythm", "rhy", "rhythym", "crunch"}
AMP_CATS = ("Amp", "Preamp")
TIER = {"low": 0, "mid": 1, "high": 2}


def drop_kind(r) -> str:
    """Why a block was left out: the pedal has no such block, the pedal holds one per type, or no close model."""
    text = " ".join(r.notes)
    if re.search(r"no SORAN equivalent for|volume/pan blocks", text):
        return "pedal has no block of this type"
    if re.search(r"SORAN has one|replaced by enabled|bypassed in this preset", text):
        return "pedal holds one block per type"
    return "no close SORAN model"


def base_record() -> bytes:
    raw = bytearray(Preset().to_raw())
    raw[8] = 0x62
    raw[82:90] = bytes([6, 0, 1, 2, 7, 3, 4, 5])
    return bytes(raw)


def label(name: str):
    n = name.lower()
    if n.startswith("no") or "quiet" in n:          # "NOFUZZ", "FUZZQUIET": negated, skip
        return None
    toks = set(re.split(r"[^a-z0-9]+", n)) | {n.replace(" ", "")}
    low = bool(toks & LOW) or any(n.startswith(w) for w in ("clean", "cln"))
    mid = bool(toks & MID)
    high = bool(toks & HIGH) or any(n.startswith(w) for w in ("od ", "lead", "solo", "fuzz", "drive", "dirt"))
    if low + mid + high != 1:
        return None                                  # "CLEANLEAD": both, skip
    return "low" if low else "mid" if mid else "high"


def run(folders, verbose=False):
    files = sorted({f for d in folders for f in Path(d).rglob("*.hlx")})
    base = base_record()
    out = collections.Counter()
    status = collections.Counter()
    kinds = collections.Counter()
    unmapped = collections.Counter()
    pairs = {"right": [], "wrong": [], "tie": []}
    fails = []
    for f in files:
        try:
            p = hlx.parse(f)
        except Exception as e:  # noqa: BLE001
            out["parse_fail"] += 1
            fails.append(f"{f.name}: parse: {e}")
            continue
        out["presets"] += 1
        for b in p.blocks:
            if b.category in AMP_CATS and not b.name.endswith("Mic Preamp"):
                out["amp_blocks"] += 1
                key = re.sub(r"^HD2_(Amp|Preamp)", "", b.model)
                if key in H.AMPS:
                    out["amp_mapped"] += 1
                else:
                    unmapped[b.model] += 1
        snaps = [s.index for s in p.snapshots] or [None]
        targets = {}
        for s in snaps:
            out["conversions"] += 1
            try:
                c = translate.translate(p, snapshot=s)
                raw = soran.build_record(c.patch, base, 98).to_raw()
                ok = len(raw) == 110 and Preset.from_raw(raw).to_raw() == raw and raw[8] == 0x62
                out["records_ok"] += ok
                if not ok:
                    fails.append(f"{f.name} s{s}: record check failed")
                for r in c.report:
                    status[r.status] += 1
                    if r.status == "dropped":
                        kinds[drop_kind(r)] += 1
                ps = p.with_snapshot(s) if s is not None else p
                t = G.target_gain(ps, c.amp_block, c.amp_info, None)     # no snapshot-name nudge
                if t is not None:
                    targets[s] = t.value
            except Exception as e:  # noqa: BLE001
                fails.append(f"{f.name} s{s}: convert: {type(e).__name__}: {e}")
        labelled = [(s.index, s.name, label(s.name)) for s in p.snapshots if label(s.name) and s.index in targets]
        for i, ni, li in labelled:
            for j, nj, lj in labelled:
                if TIER[li] < TIER[lj]:
                    d = targets[j] - targets[i]
                    k = "right" if d > 0.005 else "wrong" if d < -0.005 else "tie"
                    pairs[k].append(f"{f.name}: '{ni}' {targets[i]:.2f} vs '{nj}' {targets[j]:.2f}")
    return out, status, unmapped, pairs, fails, kinds


def report(folders, verbose=False):
    out, status, unmapped, pairs, fails, kinds = run(folders, verbose)
    n_blocks = sum(status.values())
    res = {
        "presets parsed": (out["presets"], out["presets"] + out["parse_fail"]),
        "amp blocks with a real-amp mapping": (out["amp_mapped"], out["amp_blocks"]),
        "conversions with a valid pedal record": (out["records_ok"], out["conversions"]),
        "snapshot gain order (clean < rhythm < lead), decided pairs": (len(pairs["right"]), len(pairs["right"]) + len(pairs["wrong"])),
    }
    for k, (a, b) in res.items():
        print(f"{k}: {a}/{b} = {100 * a / max(1, b):.1f}%")
    print(f"   ties (author changed no amp/drive setting between the two): {len(pairs['tie'])}")
    print(f"Helix blocks: {dict(status)}  (left out: {100 * status['dropped'] / max(1, n_blocks):.1f}%)")
    for k, v in kinds.most_common():
        print(f"   left out, {k}: {v} = {100 * v / max(1, n_blocks):.1f}% of all blocks")
    tone = n_blocks - kinds["pedal has no block of this type"] - kinds["pedal holds one block per type"]
    print(f"blocks the pedal could hold that were converted: {tone - kinds['no close SORAN model']}/{tone} = "
          f"{100 * (tone - kinds['no close SORAN model']) / max(1, tone):.1f}%")
    if unmapped:
        print("unmapped amp models:", dict(unmapped))
    for x in fails[:20]:
        print("   FAIL", x)
    for x in pairs["wrong"]:
        print("   WRONG ORDER", x)
    if verbose:
        for x in pairs["right"]:
            print("   right", x)
        for x in pairs["tie"]:
            print("   tie", x)
    return res, pairs, status, kinds


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("-")]
    report(args or [str(ROOT.parents[1] / "downloads" / "hlx")], "-v" in sys.argv)
