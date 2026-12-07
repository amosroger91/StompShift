"""Accuracy report for the amp knowledge and capture matching, against ground truth we can check.

Run:  python tests/accuracy.py            (summary)
      python tests/accuracy.py -v         (every miss)

Three tests, each scored separately:

1. Amp identity. Every Helix amp id in the model database, checked against Line 6's own "Based on" list
   (tests/data/line6_based_on.json, from https://line6.com/helix-models/). Objective.
2. Gain target. Each Helix amp at Line 6's factory-default knob settings, through gain.target_gain, checked
   against the gain classes its channel should give (Line 6's channel names: "clean channel", "lead channel",
   and the amp's well-known character). The expected classes are a judgement, so each allows two neighbouring
   classes; a miss means the estimate is clearly off, not off by a hair.
3. Capture choice. For each Helix amp based on a real amp, a pool of ~130 capture names written the way NAM
   captures are named online (spellings like "AC-30", "JCM 800", "Dual Rec", "MKIV", channel words, and
   look-alike amps such as the Mark V next to the Mark IV). SYNTHETIC: the names are written for this test,
   not taken from TONE3000. Scored the way the site picks: the best-ranked capture that "matches" the amp,
   or the built-in amp if none does. Right = the pick is a capture of the right amp. Line 6 original designs
   have no real amp, so right = no capture is claimed as a match.
"""
from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from stompshift import gain as G  # noqa: E402
from stompshift import helix_map as H  # noqa: E402
from stompshift import nam_select as NS  # noqa: E402
from stompshift.hlx import Block, model_db  # noqa: E402

DATA = ROOT / "tests" / "data"

# ------------------------------------------------------------------------------------------ 1. identity
STOP = {"the", "of", "channel", "chanel", "ch", "normal", "bright", "brilliant", "jumped", "channels", "clean",
        "lead", "drive", "crunch", "overdrive", "mega", "red", "blue", "purple", "high", "gain", "watt", "100",
        "50", "i", "ii", "1", "2", "3", "4", "with", "preamp", "and", "el34", "el4", "6l6", "amp", "design",
        "original", "line", "6", "boogie"}


def toks(s: str) -> set[str]:
    s = s.lower().replace("÷13", "divided by 13").replace("ü", "u").replace("überschall", "uberschall")
    return {t for t in re.split(r"[^a-z0-9]+", s.replace("-", "")) if t}


def identity():
    off = json.loads((DATA / "line6_based_on.json").read_text(encoding="utf-8"))["amps"]
    rows = []
    for key, based in off.items():
        info = H.AMPS.get(key)
        if based is None:
            rows.append((key, None, info.real if info else None, "no Line 6 entry"))
            continue
        if info is None:
            rows.append((key, False, None, f"unmapped (Line 6: {based})"))
            continue
        if based.startswith("Line 6 Original"):
            ok = info.real.startswith("Line 6 original")
        else:
            want = toks(based) - STOP
            ok = want <= (toks(info.real) - STOP)
        rows.append((key, ok, info.real, f"Line 6: {based}"))
    return rows


# --------------------------------------------------------------------------------------------- 2. gain
CLEANISH = {"clean", "edge of breakup"}
EDGE_CRUNCH = {"edge of breakup", "crunch"}
CRUNCH_HIGH = {"crunch", "high gain"}
HIGH = {"high gain", "saturated"}
EXPECT: dict[str, set[str]] = {}
for k in ("USDoubleNrm USDoubleVib JazzRivet120 USSuperNorm USSuperVib USDeluxeNrm USDeluxeVib USPrincess "
          "CaliTexasCh1 ArchetypeClean PlacaterClean SoloLeadClean PVVitriolClean CaliIVR1 Line6Clarity "
          "TucknGo Cali400Ch1 Agua51 AguaSledge CaliBass USDripmanNorm GCougar800 WoodyBlue BusyOneCh1 "
          "SVBeastNrm SVBeastBrt SVT4Pro").split():
    EXPECT[k] = CLEANISH
for k in ("EssexA30 EssexA15 A30FawnNrm A30FawnBrt MatchstickCh1 MatchstickCh2 MatchstickJump DividedDuo "
          "InterstateZed USSmallTweed TweedBluesNrm TweedBluesBrt FullertonNrm FullertonBrt FullertonJump "
          "GrammaticoNrm GrammaticoBrt GrammaticoJump GSG100 VoltageQueen SoupPro StoneAge185 MailOrderTwin "
          "BritPlexiNrm BritPlexiBrt BritPlexiJump BritJ45Nrm BritJ45Brt BritTremNrm BritTremBrt BritTremJump "
          "BritP75Nrm BritP75Brt WhoWatt100 Mandarin80 MoonNrm MoonBrt MoonJump Cartographer DerailedIngrid "
          "GermanMahadeva Line6Carillon Line6Aristocrat Line6Ventoux Line6Litigator DelSol300 BusyOneCh2 "
          "BusyOneJump Cali400Ch2 MandarinBass200").split():
    EXPECT[k] = EDGE_CRUNCH
for k in ("Brit2204 Brit2203 Line62204Mod SoloLeadCrunch CaliTexasCh2 CaliIVR2 PVVitriolCrunch MandarinRocker "
          "GermanXtraBlue EVPanamaBlue RevvGenPurple Line6Elmsley PlacaterDirty CaliIVLead ArchetypeLead "
          "Line6Voltage Line6Kinetic").split():
    EXPECT[k] = CRUNCH_HIGH
for k in ("CaliRectifire SoloLeadOD PVPanama EVPanamaRed ANGLMeteor DasBenzinMega DasBenzinLead GermanUbersonic "
          "GermanXtraRed RevvGenRed PVVitriolLead Line6Elektrik Line6Doom Line6Epic Line6Fatality Line6Badonk "
          "Line6Oblivion").split():
    EXPECT[k] = HIGH


class _Preset:
    def __init__(self, blocks):
        self.blocks = blocks


def default_block(key: str) -> Block:
    mid = f"HD2_Amp{key}"
    m = model_db()["models"][mid]
    params = {p[0]: p[5] for p in m["p"]}
    return Block(dsp=0, key="block0", model=mid, name=m["n"], category="Amp", position=0, path=0,
                 enabled=True, params=params)


def target_for(key: str):
    b = default_block(key)
    return G.target_gain(_Preset([b]), b, H.AMPS[key])


def gain_rows():
    rows = []
    for key, want in EXPECT.items():
        if key not in H.AMPS:
            rows.append((key, False, None, "unmapped"))
            continue
        t = target_for(key)
        rows.append((key, t.label in want, f"{t.label} ({t.value:.2f})", f"expected {' or '.join(sorted(want))}"))
    return rows


# --------------------------------------------------------------------------------- 3. capture choice
# family -> capture names (synthetic, written in the styles NAM captures are named online)
POOL: dict[str, list[str]] = {
    "ac30": ["Vox AC30 Top Boost Clean", "AC-30 TB Crunch", "Vox AC30HW Normal Channel", "AC30 Fawn Edge",
             "VOX AC 30 Brilliant Pushed"],
    "ac15": ["Vox AC15CH Crystal Clean Normal", "Vox AC15CH Crunch TB", "AC-15 Edge of Breakup"],
    "dc30": ["Matchless DC-30 Ch2 Edge", "Matchless DC30 Crunch", "Matchless DC 30 Clean"],
    "jrt": ["Divided by 13 JRT 9/15 Clean", "Div13 JRT 9-15 Crunch"],
    "route66": ["Dr Z Route 66 Edge", "Dr. Z Route66 Crunch"],
    "deluxe": ["Fender '65 Deluxe Reverb Clean", "Deluxe Reverb Vibrato Ch Edge", "Blackface Deluxe Reverb Pushed"],
    "twin": ["Fender Twin Reverb Clean", "65 Twin Reverb Vibrato Channel", "Blackface Twin Clean"],
    "princeton": ["Fender Princeton Reverb Clean", "'68 Princeton Reverb Edge"],
    "champ": ["Fender Tweed Champ 5F1 Crunch", "Champ 5F1 Clean"],
    "super": ["Fender Super Reverb Clean", "Super Reverb 4x10 Edge"],
    "bassman": ["Fender '59 Bassman 5F6-A Crunch", "Tweed Bassman Bright Edge", "Bassman 5F6A Clean"],
    "tweeddeluxe": ["Fender Tweed Deluxe 5E3 Crunch", "5C3 Tweed Deluxe Edge"],
    "lagrange": ["Grammatico LaGrange Clean", "Grammatico LaGrange Jumped Crunch"],
    "gsg": ["Grammatico GSG100 Crunch", "Grammatico GSG 100 Clean"],
    "vintagequeen": ["Victoria Vintage Queen Edge", "Victoria Vintage Queen Crunch"],
    "electroking": ["Victoria Electro King Crunch"],
    "s6616": ["Supro S6616 Crunch", "Supro 6616 Edge"],
    "supro1624": ["Supro 1624T Dual Tone Clean"],
    "eh185": ["Gibson EH-185 Crunch", "Gibson EH185 Edge"],
    "ga40": ["Gibson GA-40 Les Paul Amp Edge"],
    "s1484": ["Silvertone 1484 Twin Twelve Crunch", "Silvertone 1484 Edge"],
    "s1482": ["Silvertone 1482 Clean"],
    "jc120": ["Roland JC-120 Jazz Chorus Clean", "JC120 Clean"],
    "lonestar": ["Mesa Lone Star Clean Ch1", "Mesa Boogie Lone Star Drive Ch2"],
    "mark4": ["Mesa Boogie Mark IV Lead", "Mesa MKIV Rhythm 1 Clean", "Mark 4 Lead Channel", "Mesa Mark IV R2 Crunch"],
    "mark5": ["Mesa Mark V Extreme Lead", "Mesa Mark V Clean"],
    "rectifier": ["Mesa Dual Rectifier Modern Red", "Mesa Dual Rec Vintage Orange", "Recto Modern High Gain"],
    "archon": ["PRS Archon Lead", "PRS Archon Clean"],
    "plexi": ["Marshall Super Lead 1959 Plexi Crunch", "Marshall Plexi 100W Jumped", "1959SLP Plexi Bright"],
    "jtm45": ["Marshall JTM45 Crunch", "JTM 45 Edge"],
    "jtm50": ["Marshall JTM50 Jumped", "JTM-50 Crunch"],
    "jcm800": ["Marshall JCM800 2204 Crunch", "JCM 800 2203 Lead", "Marshall 2204 High Gain"],
    "park75": ["Park 75 Crunch", "Park 75 Jumped"],
    "trainwreck": ["Trainwreck Express Crunch", "Trainwreck Circuits Express Edge"],
    "cartographer": ["Ben Adrian Cartographer Crunch"],
    "hiwatt": ["Hiwatt DR103 Custom 100 Crunch", "Hiwatt DR-103 Clean"],
    "or80": ["Orange OR80 Crunch", "Orange OR-80 Edge"],
    "rockerverb": ["Orange Rockerverb 100 MKIII Dirty", "Orange Rockerverb Clean"],
    "th30": ["Orange TH30 Crunch"],
    "modelt": ["Sunn Model T Crunch", "Sunn Model T Jumped"],
    "be100": ["Friedman BE-100 BE Channel", "Friedman BE100 HBE", "Friedman BE-100 Clean"],
    "dirtyshirley": ["Friedman Dirty Shirley Crunch"],
    "slo": ["Soldano SLO-100 Overdrive", "Soldano SLO100 Crunch", "SLO 100 Clean"],
    "shiva": ["Bogner Shiva Ch2 Crunch", "Bogner Shiva Clean"],
    "uberschall": ["Bogner Uberschall High Gain", "Bogner Überschall Lead"],
    "ecstasy": ["Bogner Ecstasy 101B Red", "Bogner Ecstasy Blue Channel"],
    "fireball": ["ENGL Fireball 100 Lead", "ENGL Fireball Crunch"],
    "powerball": ["ENGL Powerball II Lead"],
    "vh4": ["Diezel VH4 Ch3 Mega", "Diezel VH4 Lead"],
    "herbert": ["Diezel Herbert Ch3"],
    "revv": ["Revv Generator 120 Red", "Revv Gen 120 Purple"],
    "pv5150": ["Peavey 5150 Lead", "Peavey 5150 Block Letter Crunch"],
    "evh5150": ["EVH 5150 III Red", "EVH 5150III 100W Blue", "5150 III 6L6 Red"],
    "invective": ["Peavey Invective Lead", "Peavey Invective Clean", "Peavey Invective 120 Crunch"],
    "tworock": ["Two Rock Classic Reverb Clean"],
    "dumble": ["Dumble ODS Overdrive Special"],
    "svt": ["Ampeg SVT Classic Clean", "Ampeg SVT Bright Grit"],
    "svt4": ["Ampeg SVT-4 Pro Clean"],
    "b15": ["Ampeg B-15 Portaflex Clean", "Ampeg B15NF Edge"],
    "mesa400": ["Mesa Bass 400+ Ch1 Clean", "Mesa 400 Plus Ch2 Grit"],
    "carbine": ["Mesa M9 Carbine Clean"],
    "db751": ["Aguilar DB751 Clean", "Aguilar DB 751 Drive"],
    "tonehammer": ["Aguilar Tone Hammer 500 Clean"],
    "gk800": ["Gallien-Krueger 800RB Clean", "GK 800RB Clean"],
    "bc1": ["Pearce BC-1 Ch2 Grit"],
    "coliseum": ["Sunn Coliseum 300 Crunch"],
    "ac360": ["Acoustic 360 Bass Amp Clean"],
    "silverbassman": ["Fender Bassman 100 Silverface Clean"],
}
# Holdout: different spellings, written once and never tuned against (run with --holdout). The look-alike
# amps of POOL stay in as distractors.
HOLDOUT: dict[str, list[str]] = {
    "ac30": ["VOX AC-30CC2 Top Boost Chime", "AC30 Normal Ch Pushed"], "ac15": ["AC15C1 Clean", "VOX AC 15 Top Boost Dirty"],
    "dc30": ["Matchless DC30 Ch1 Clean"], "jrt": ["Divided By Thirteen JRT915 Crunch"], "route66": ["DrZ Route 66 Clean"],
    "deluxe": ["Fender Deluxe Reverb '65 Reissue Edge"], "twin": ["Fender 65 Twin Reverb Reissue Clean"],
    "princeton": ["Princeton Reverb Blackface Clean"], "champ": ["Fender 5F1 Champ Edge"],
    "super": ["Fender Super Reverb 1966 Edge"], "bassman": ["Fender Bassman 59 RI Crunch"],
    "tweeddeluxe": ["Fender Tweed Deluxe 5E3 Clean"], "lagrange": ["Grammatico La Grange Crunch"],
    "gsg": ["Grammatico GSG Clean"], "vintagequeen": ["Victoria Vintage Queen 2x12 Clean"], "s6616": ["Supro S6616 Clean"],
    "eh185": ["Gibson EH 185 Clean"], "s1484": ["Silvertone 1484 Clean"], "jc120": ["Roland Jazz Chorus 120 Clean"],
    "lonestar": ["Mesa Boogie Lonestar Clean"], "mark4": ["Mesa/Boogie MK IV Lead"], "rectifier": ["Mesa Boogie Rectifier Modern"],
    "archon": ["PRS Archon 100 Clean"], "plexi": ["Marshall 1959 Super Lead Plexi Jumped"], "jtm45": ["Marshall JTM-45 Clean"],
    "jtm50": ["Marshall JTM 50 Crunch"], "jcm800": ["Marshall JCM-800 Lead"], "park75": ["Park 75 Clean"],
    "trainwreck": ["Trainwreck Express Clean"], "hiwatt": ["Hiwatt DR 103 Clean"], "or80": ["Orange OR 80 Crunch"],
    "rockerverb": ["Orange Rockerverb MKIII Crunch"], "modelt": ["Sunn Model-T Jumped"], "be100": ["Friedman BE 100 Clean"],
    "slo": ["Soldano SLO Lead"], "shiva": ["Bogner Shiva Clean"], "uberschall": ["Bogner Uberschall Twin Jet"],
    "ecstasy": ["Bogner Ecstasy 101B Blue"], "fireball": ["ENGL Fireball 100 Clean"], "vh4": ["Diezel VH-4 Ch3"],
    "revv": ["Revv Generator Purple"], "pv5150": ["Peavey 5150 Rhythm Crunch"], "evh5150": ["EVH 5150 III 50W Red"],
    "invective": ["Peavey Invective Crunch"], "svt": ["Ampeg SVT CL Clean"], "b15": ["Ampeg B15 Clean"],
    "mesa400": ["Mesa Bass 400 Clean"], "db751": ["Aguilar DB 751 Clean"], "tonehammer": ["Aguilar Tonehammer Clean"],
    "gk800": ["GK 800 RB Clean"], "ac360": ["Acoustic 360 Clean"], "coliseum": ["Sunn Coliseum Clean"],
    "bc1": ["Pearce BC1 Clean"], "carbine": ["Mesa Carbine M9 Clean"], "silverbassman": ["Fender Silverface Bassman Clean"],
    "svt4": ["Ampeg SVT4 Pro Clean"], "cartographer": ["Cartographer Ben Adrian Edge"],
}
DISTRACTORS = ("electroking", "supro1624", "ga40", "s1482", "mark5", "th30", "dirtyshirley", "powerball", "herbert",
               "tworock", "dumble")

# Helix key prefix -> right family (keys not listed are Line 6 originals or have no capture family)
FAMILY = [
    ("EssexA30", "ac30"), ("A30Fawn", "ac30"), ("EssexA15", "ac15"), ("Matchstick", "dc30"), ("DividedDuo", "jrt"),
    ("InterstateZed", "route66"), ("USDeluxe", "deluxe"), ("USDouble", "twin"), ("USPrincess", "princeton"),
    ("USSmallTweed", "champ"), ("USSuper", "super"), ("TweedBlues", "bassman"), ("Fullerton", "tweeddeluxe"),
    ("Grammatico", "lagrange"), ("GSG100", "gsg"), ("VoltageQueen", "vintagequeen"), ("SoupPro", "s6616"),
    ("StoneAge185", "eh185"), ("MailOrderTwin", "s1484"), ("JazzRivet120", "jc120"), ("CaliTexas", "lonestar"),
    ("CaliIV", "mark4"), ("CaliRectifire", "rectifier"), ("Archetype", "archon"), ("BritPlexi", "plexi"),
    ("BritJ45", "jtm45"), ("BritTrem", "jtm50"), ("Brit2204", "jcm800"), ("Brit2203", "jcm800"),
    ("BritP75", "park75"), ("DerailedIngrid", "trainwreck"), ("Cartographer", "cartographer"),
    ("WhoWatt100", "hiwatt"), ("Mandarin80", "or80"), ("MandarinRocker", "rockerverb"), ("Moon", "modelt"),
    ("Placater", "be100"), ("SoloLead", "slo"), ("GermanMahadeva", "shiva"), ("GermanUbersonic", "uberschall"),
    ("GermanXtra", "ecstasy"), ("ANGLMeteor", "fireball"), ("DasBenzin", "vh4"), ("RevvGen", "revv"),
    ("PVPanama", "pv5150"), ("EVPanama", "evh5150"), ("PVVitriol", "invective"), ("SVBeast", "svt"),
    ("SVT4Pro", "svt4"), ("TucknGo", "b15"), ("Cali400", "mesa400"), ("CaliBass", "carbine"), ("Agua51", "db751"),
    ("AguaSledge", "tonehammer"), ("GCougar800", "gk800"), ("BusyOne", "bc1"), ("DelSol300", "coliseum"),
    ("WoodyBlue", "ac360"), ("USDripmanNorm", "silverbassman"),
]


def family_of(key: str):
    return next((f for p, f in FAMILY if key.startswith(p)), None)


def rank_py(names, info, target):
    out = []
    for fam, n in names:
        s, r = NS.score_name(n, info)
        est = G.estimate_from_text(n)
        b, _ = G.match_bonus(target, est)
        out.append((s + b, n, fam, r, est))
    out.sort(key=lambda x: -x[0])
    return out


def capture_rows(holdout=False):
    pool = {**HOLDOUT, **{d: POOL[d] for d in DISTRACTORS}} if holdout else POOL
    names = [(f, n) for f, ns in pool.items() for n in ns]
    rows = []
    for key, info in H.AMPS.items():
        fam = family_of(key)
        original = info.real.startswith("Line 6 original")
        if fam is None and not original:
            continue
        mid = f"HD2_Amp{key}"
        target = target_for(key) if mid in model_db()["models"] else None
        ranked = rank_py(names, info, target)
        pick = next((x for x in ranked if any(r.startswith("matches") for r in x[3])), None)
        if original:
            ok = pick is None
            got = "built-in amp" if pick is None else f"{pick[1]} [{pick[2]}]"
            rows.append((key, ok, got, "Line 6 original: no capture should claim a match"))
            continue
        ok = pick is not None and pick[2] == fam
        got = "built-in amp (no match)" if pick is None else f"{pick[1]} [{pick[2]}]"
        # channel check: the picked capture's gain (from its name) near the target
        if ok and target is not None and not math.isnan(pick[4].value):
            ok_ch = abs(pick[4].value - target.value) < 0.3
            # fair version: among this amp's captures in the pool, was the pick (one of) the closest in gain?
            same = [abs(x[4].value - target.value) for x in ranked if x[2] == fam and not math.isnan(x[4].value)]
            best = abs(pick[4].value - target.value) <= min(same) + 0.05
        else:
            ok_ch = best = None
        rows.append((key, ok, got, f"want {fam}" + ("" if ok_ch is None else ("; channel ok" if ok_ch else
                                                                              f"; channel off (target {target.label})"))
                     + ("" if best is None else ("; closest available" if best else "; a closer-gain capture existed"))))
    return rows


def best_score(rows):
    hits = [r for r in rows if r[1] and ("closest available" in r[3] or "closer-gain" in r[3])]
    return sum("closest available" in r[3] for r in hits), len(hits)


def channel_score(rows):
    hits = [r for r in rows if r[1] and "channel" in r[3]]
    return sum("channel ok" in r[3] for r in hits), len(hits)


def report(verbose=False, holdout=False):
    res = {}
    for title, rows in (("1. Amp identity vs Line 6's list", identity()),
                        ("2. Gain target at Line 6 default settings", gain_rows()),
                        (f"3. Capture choice ({'HOLDOUT' if holdout else 'synthetic'} name pool)", capture_rows(holdout))):
        scored = [r for r in rows if r[1] is not None]
        good = sum(1 for r in scored if r[1])
        res[title] = (good, len(scored))
        print(f"{title}: {good}/{len(scored)} = {100 * good / max(1, len(scored)):.1f}%")
        if title.startswith("3"):
            c, n = channel_score(rows)
            res["3b. right channel"] = (c, n)
            print(f"   of the right-amp picks, gain/channel close to the target: {c}/{n}")
            b, nb = best_score(rows)
            res["3c. closest-gain capture"] = (b, nb)
            print(f"   of the right-amp picks, the closest-gain capture of that amp in the pool: {b}/{nb}")
        for r in rows:
            if r[1] is False or (verbose and r[1] is None) or (verbose and ("channel off" in str(r[3]) or "closer-gain" in str(r[3]))):
                print(f"   {'MISS' if r[1] is False else '    '} {r[0]:18} got {r[2]}  ({r[3]})")
    return res


if __name__ == "__main__":
    report("-v" in sys.argv, "--holdout" in sys.argv)
