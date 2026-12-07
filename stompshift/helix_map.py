"""Helix model knowledge: which real gear each Helix model is based on, and the closest SORAN stock model.

The "based on" column follows Line 6's published model lists (Helix/HX owner's manuals, "Based on" notes).
Soran model names are exactly those of open_stomp.catalog (AMP_MODELS / CAB_MODELS / ...); `soran.py`
resolves them to indices and raises if a name is not in the pedal's catalogue, so nothing here can invent a model.

confidence: "high" = same circuit family on both sides; "medium" = same character/voicing family;
"low" = no equivalent, nearest by gain/voicing only.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class AmpInfo:
    real: str                 # real-world amp (Line 6's "based on")
    soran_amp: str            # closest SORAN stock amp
    soran_cab: str            # matching SORAN stock cab
    query: str                # TONE3000 search query for a NAM capture of the real amp
    confidence: str = "medium"
    clean: bool = False       # clean/edge-of-breakup platform (used to rank captures)


# Key: Helix model id without the "HD2_Amp" / "HD2_Preamp" prefix.
AMPS: dict[str, AmpInfo] = {
    # Vox family
    "EssexA30": AmpInfo("Vox AC30 Top Boost", "Voxy 30HW", "Voxy 212", "Vox AC30", "high", True),
    "EssexA15": AmpInfo("Vox AC15", "Voxy 30HW", "Voxy 212", "Vox AC15", "high", True),
    "A30FawnNrm": AmpInfo("Vox AC30 Fawn (Normal)", "Voxy 30HW", "Voxy 212", "Vox AC30", "high", True),
    "A30FawnBrt": AmpInfo("Vox AC30 Fawn (Brilliant)", "Voxy 30HW", "Voxy 212", "Vox AC30", "high", True),
    "MatchstickCh1": AmpInfo("Matchless DC-30 (Ch 1)", "Voxy 30HW", "Voxy 212", "Matchless DC30", "medium", True),
    "MatchstickCh2": AmpInfo("Matchless DC-30 (Ch 2)", "Voxy 30HW", "Voxy 212", "Matchless DC30", "medium", True),
    "MatchstickJump": AmpInfo("Matchless DC-30 (jumped)", "Voxy 30HW", "Voxy 212", "Matchless DC30", "medium", True),
    "DividedDuo": AmpInfo("Divided by 13 JRT 9/15", "Voxy 30HW", "Voxy 212", "Divided by 13", "medium", True),
    "InterstateZed": AmpInfo("Dr. Z Route 66", "Voxy 30HW", "Voxy 212", "Dr Z Route 66", "low", True),
    "Line6Carillon": AmpInfo("Line 6 original (AC-style)", "Voxy 30HW", "Voxy 212", "Vox AC30", "low", True),
    # Fender family
    "USDeluxeNrm": AmpInfo("Fender Deluxe Reverb (Normal)", "Deluxe Rev", "Deluxe 112", "Fender Deluxe Reverb", "high", True),
    "USDeluxeVib": AmpInfo("Fender Deluxe Reverb (Vibrato)", "Deluxe Rev", "Deluxe 112", "Fender Deluxe Reverb", "high", True),
    "USDoubleNrm": AmpInfo("Fender Twin Reverb (Normal)", "Black Twin", "Twin 212", "Fender Twin Reverb", "high", True),
    "USDoubleVib": AmpInfo("Fender Twin Reverb (Vibrato)", "Black Twin", "Twin 212", "Fender Twin Reverb", "high", True),
    "USPrincess": AmpInfo("Fender Princeton Reverb", "Prince Rev", "Prince 112", "Fender Princeton Reverb", "high", True),
    "USSmallTweed": AmpInfo("Fender Champ (5F1)", "Tweed 5F1", "Tweed 110", "Fender Champ", "high", True),
    "USSuperNorm": AmpInfo("Fender Super Reverb (Normal)", "Black Twin", "Bassguy 410", "Fender Super Reverb", "medium", True),
    "USSuperVib": AmpInfo("Fender Super Reverb (Vibrato)", "Black Twin", "Bassguy 410", "Fender Super Reverb", "medium", True),
    "TweedBluesNrm": AmpInfo("Fender Bassman 5F6-A (Normal)", "Bassguy", "Bassguy 410", "Fender Bassman", "high", True),
    "TweedBluesBrt": AmpInfo("Fender Bassman 5F6-A (Bright)", "Bassguy", "Bassguy 410", "Fender Bassman", "high", True),
    "FullertonNrm": AmpInfo("Fender 5C3 Tweed Deluxe", "Tweed 5F8", "Tweed 210", "Fender Tweed Deluxe", "medium", True),
    "FullertonBrt": AmpInfo("Fender 5C3 Tweed Deluxe", "Tweed 5F8", "Tweed 210", "Fender Tweed Deluxe", "medium", True),
    "FullertonJump": AmpInfo("Fender 5C3 Tweed Deluxe (jumped)", "Tweed 5F8", "Tweed 210", "Fender Tweed Deluxe", "medium"),
    "GrammaticoNrm": AmpInfo("Grammatico LaGrange (Normal)", "Bassguy", "Bassguy 410", "Grammatico", "medium", True),
    "GrammaticoBrt": AmpInfo("Grammatico LaGrange (Bright)", "Bassguy", "Bassguy 410", "Grammatico", "medium", True),
    "GrammaticoJump": AmpInfo("Grammatico LaGrange (jumped)", "Bassguy", "Bassguy 410", "Grammatico", "medium"),
    "GSG100": AmpInfo("Grammatico GSG100", "Bassguy", "Bassguy 410", "Grammatico", "medium", True),
    "VoltageQueen": AmpInfo("Victoria Vintage Queen", "Tweed 5F8", "Tweed 210", "Victoria Vintage Queen", "low", True),
    "SoupPro": AmpInfo("Supro S6616", "Tweed 5F1", "Tweed 110", "Supro", "medium", True),
    "StoneAge185": AmpInfo("Gibson EH-185", "Tweed 5F1", "Tweed 110", "Gibson EH-185", "low", True),
    "MailOrderTwin": AmpInfo("Silvertone 1484", "Black Twin", "Twin 212", "Silvertone 1484", "low", True),
    "JazzRivet120": AmpInfo("Roland JC-120 Jazz Chorus", "Jazz CL", "Jazz 212", "Roland JC-120", "high", True),
    "Line6Clarity": AmpInfo("Line 6 original (clean)", "Jazz CL", "Jazz 212", "clean amp", "low", True),
    # Dumble-style
    "Line6Aristocrat": AmpInfo("Line 6 original (Dumble-style)", "Bdotone CL", "Bdotone 212", "Dumble", "low", True),
    "Line6Litigator": AmpInfo("Line 6 original (Dumble ODS-style)", "ODS-100", "ODS 212", "Dumble Overdrive Special", "low"),
    # Mesa
    "CaliTexasCh1": AmpInfo("Mesa/Boogie Lone Star (Clean)", "Mes LStar CL", "Mes EV 112", "Mesa Lone Star", "high", True),
    "CaliTexasCh2": AmpInfo("Mesa/Boogie Lone Star (Drive)", "Mes LStar CL", "Mes EV 112", "Mesa Lone Star", "medium"),
    "CaliIVLead": AmpInfo("Mesa/Boogie Mark IV (Lead)", "Mes MKIV Lead", "Mes Trad 412", "Mesa Mark IV", "high"),
    "CaliIVR1": AmpInfo("Mesa/Boogie Mark IV (Ch I, Clean)", "Mes MKIV Lead", "Mes Trad 412", "Mesa Mark IV", "medium", True),
    "CaliIVR2": AmpInfo("Mesa/Boogie Mark IV (Ch II)", "Mes MKIV Lead", "Mes Trad 412", "Mesa Mark IV", "medium"),
    "CaliRectifire": AmpInfo("Mesa/Boogie Dual Rectifier", "Mes Rector", "Mes OS 412", "Mesa Dual Rectifier", "high"),
    "ArchetypeClean": AmpInfo("Paul Reed Smith (PRS) Archon (Clean)", "Mes LStar CL", "Mes EV 112", "PRS Archon", "low", True),
    "ArchetypeLead": AmpInfo("Paul Reed Smith (PRS) Archon (Lead)", "Mes Rector", "Mes OS 412", "PRS Archon", "low"),
    # Marshall family
    "BritPlexiNrm": AmpInfo("Marshall Super Lead 100 (Normal)", "Mar Plexi100", "Mar G12M 412", "Marshall Plexi", "high"),
    "BritPlexiBrt": AmpInfo("Marshall Super Lead 100 (Bright)", "Mar Plexi100", "Mar G12M 412", "Marshall Plexi", "high"),
    "BritPlexiJump": AmpInfo("Marshall Super Lead 100 (jumped)", "Mar Plexi100", "Mar G12M 412", "Marshall Plexi", "high"),
    "BritJ45Nrm": AmpInfo("Marshall JTM45 (Normal)", "Mar J45", "Mar G12M 412", "Marshall JTM45", "high"),
    "BritJ45Brt": AmpInfo("Marshall JTM45 (Bright)", "Mar J45", "Mar G12M 412", "Marshall JTM45", "high"),
    "BritTremNrm": AmpInfo("Marshall JTM50 (Normal)", "Mar J45", "Mar G12M 412", "Marshall JTM50", "medium"),
    "BritTremBrt": AmpInfo("Marshall JTM50 (Bright)", "Mar J45", "Mar G12M 412", "Marshall JTM50", "medium"),
    "BritTremJump": AmpInfo("Marshall JTM50 (jumped)", "Mar J45", "Mar G12M 412", "Marshall JTM50", "medium"),
    "Brit2204": AmpInfo("Marshall JCM800 2204", "Mar J800", "Mar V30 412", "Marshall JCM800", "high"),
    "Brit2203": AmpInfo("Marshall JCM800 2203", "Mar J800", "Mar V30 412", "Marshall JCM800", "high"),
    "Line62204Mod": AmpInfo("Line 6 original (modded JCM800)", "Mar J800", "Mar V30 412", "Marshall JCM800", "medium"),
    "BritP75Nrm": AmpInfo("Park 75 (Normal)", "Mar Plexi100", "Mar G12M 412", "Park 75", "medium"),
    "BritP75Brt": AmpInfo("Park 75 (Bright)", "Mar Plexi100", "Mar G12M 412", "Park 75", "medium"),
    "DerailedIngrid": AmpInfo("Trainwreck Circuits Express", "Mar Plexi100", "Mar G12M 412", "Trainwreck Express", "low"),
    "Cartographer": AmpInfo("Ben Adrian Cartographer", "Mar Plexi100", "Mar G12M 412", "Ben Adrian Cartographer", "low"),
    "WhoWatt100": AmpInfo("Hiwatt DR103", "Mar Plexi100", "Mar G12M 412", "Hiwatt DR103", "medium", True),
    "Mandarin80": AmpInfo("Orange OR80", "Mar Plexi100", "Mar V30 412", "Orange OR80", "low"),
    "MandarinRocker": AmpInfo("Orange Rockerverb 100 MkIII", "Mar J800", "Mar V30 412", "Orange Rockerverb", "low"),
    "MoonNrm": AmpInfo("Sunn Model T (Normal)", "Mar Plexi100", "Mar G12M 412", "Sunn Model T", "low"),
    "MoonBrt": AmpInfo("Sunn Model T (Bright)", "Mar Plexi100", "Mar G12M 412", "Sunn Model T", "low"),
    "MoonJump": AmpInfo("Sunn Model T (jumped)", "Mar Plexi100", "Mar G12M 412", "Sunn Model T", "low"),
    "Line6Ventoux": AmpInfo("Line 6 original (British crunch)", "Mar J800", "Mar V30 412", "Marshall", "low"),
    # Friedman / Soldano / Bogner / boutique high gain
    "PlacaterClean": AmpInfo("Friedman BE-100 (Clean)", "Fryman HB", "Fryman 412", "Friedman BE-100", "medium", True),
    "PlacaterDirty": AmpInfo("Friedman BE-100 (BE/HBE)", "Fryman HB", "Fryman 412", "Friedman BE-100", "high"),
    "SoloLeadClean": AmpInfo("Soldano SLO-100 (Clean)", "Soloist 100", "SLO 412", "Soldano SLO-100", "medium", True),
    "SoloLeadCrunch": AmpInfo("Soldano SLO-100 (Crunch)", "Soloist 100", "SLO 412", "Soldano SLO-100", "high"),
    "SoloLeadOD": AmpInfo("Soldano SLO-100 (Overdrive)", "Soloist 100", "SLO 412", "Soldano SLO-100", "high"),
    "GermanMahadeva": AmpInfo("Bogner Shiva", "Mar J800", "Mar V30 412", "Bogner Shiva", "low"),
    "GermanUbersonic": AmpInfo("Bogner Überschall", "Mes Rector", "Mes OS 412", "Bogner Uberschall", "low"),
    "GermanXtraBlue": AmpInfo("Bogner Ecstasy 101B (Blue)", "Fryman HB", "Fryman 412", "Bogner Ecstasy", "low"),
    "GermanXtraRed": AmpInfo("Bogner Ecstasy 101B (Red)", "Fryman HB", "Fryman 412", "Bogner Ecstasy", "low"),
    "ANGLMeteor": AmpInfo("ENGL Fireball 100", "Mes Rector", "Mes OS 412", "ENGL Fireball", "low"),
    "DasBenzinMega": AmpInfo("Diezel VH4 (Mega)", "Mes Rector", "Mes OS 412", "Diezel VH4", "low"),
    "DasBenzinLead": AmpInfo("Diezel VH4 (Lead)", "Mes Rector", "Mes OS 412", "Diezel VH4", "low"),
    "RevvGenRed": AmpInfo("Revv Generator 120 (Red)", "Mes Rector", "Mes OS 412", "Revv Generator", "low"),
    "RevvGenPurple": AmpInfo("Revv Generator 120 (Purple)", "Mes Rector", "Mes OS 412", "Revv Generator", "low"),
    # Peavey / EVH
    "PVPanama": AmpInfo("Peavey 5150", "PVH 61", "PVH 412", "Peavey 5150", "high"),
    "PVVitriolClean": AmpInfo("Peavey Invective (Clean)", "PVH 61", "PVH 412", "Peavey Invective", "low", True),
    "PVVitriolCrunch": AmpInfo("Peavey Invective (Crunch)", "PVH 61", "PVH 412", "Peavey Invective", "medium"),
    "PVVitriolLead": AmpInfo("Peavey Invective (Lead)", "PVH 61", "PVH 412", "Peavey Invective", "medium"),
    "EVPanamaRed": AmpInfo("EVH 5150III (Red)", "Eddie 51", "Eddie 412", "EVH 5150III", "high"),
    "EVPanamaBlue": AmpInfo("EVH 5150III (Blue)", "Eddie 51", "Eddie 412", "EVH 5150III", "high"),
    # Bass amps (Line 6's "based on" list; the SORAN has five bass amps)
    "SVBeastNrm": AmpInfo("Ampeg SVT (Normal)", "Ampug SV Bass", "Ampug 810", "Ampeg SVT", "high"),
    "SVBeastBrt": AmpInfo("Ampeg SVT (Bright)", "Ampug SV Bass", "Ampug 810", "Ampeg SVT", "high"),
    "SVT4Pro": AmpInfo("Ampeg SVT-4 Pro", "Ampug SV Bass", "Ampug 810", "Ampeg SVT-4 Pro", "medium"),
    "TucknGo": AmpInfo("Ampeg B-15NF Portaflex", "Ampug Port Bass", "Ampug 410", "Ampeg B-15", "high", True),
    "Cali400Ch1": AmpInfo("Mesa/Boogie Bass 400+ (Ch 1, Clean)", "Mes 400 Bass", "Mes 410", "Mesa Bass 400", "high", True),
    "Cali400Ch2": AmpInfo("Mesa/Boogie Bass 400+ (Ch 2)", "Mes 400 Bass", "Mes 410", "Mesa Bass 400", "high"),
    "CaliBass": AmpInfo("Mesa/Boogie M9 Carbine", "Mes 400 Bass", "Mes 410", "Mesa M9 Carbine", "medium", True),
    "Agua51": AmpInfo("Aguilar DB51", "Agula DP751", "Agula 810", "Aguilar DB751", "medium", True),
    "AguaSledge": AmpInfo("Aguilar Tone Hammer", "Agula DP751", "Agula 810", "Aguilar Tone Hammer", "medium", True),
    "USDripmanNorm": AmpInfo("Fender Silver Panel Bassman", "FR Bass", "FR 210", "Fender Silverface Bassman", "medium", True),
    "GCougar800": AmpInfo("Gallien-Krueger GK 800RB", "FR Bass", "FR 210", "Gallien-Krueger 800RB", "low", True),
    "BusyOneCh1": AmpInfo("Pearce BC-1 preamp (Ch 1, Clean)", "FR Bass", "FR 210", "Pearce BC-1", "low", True),
    "BusyOneCh2": AmpInfo("Pearce BC-1 preamp (Ch 2)", "FR Bass", "FR 210", "Pearce BC-1", "low"),
    "BusyOneJump": AmpInfo("Pearce BC-1 preamp (jumped)", "FR Bass", "FR 210", "Pearce BC-1", "low"),
    "DelSol300": AmpInfo("Sunn Coliseum 300", "Ampug SV Bass", "Ampug 810", "Sunn Coliseum", "low"),
    "WoodyBlue": AmpInfo("Acoustic 360", "Ampug SV Bass", "Ampug 810", "Acoustic 360", "low", True),
    # not on Line 6's published list; the name points to an Orange bass head
    "MandarinBass200": AmpInfo("Orange bass amp (Bass 200)", "Ampug SV Bass", "Ampug 810", "Orange bass", "low"),
    # Line 6 originals (no real amp)
    "Line6Elektrik": AmpInfo("Line 6 original (high gain)", "Mes Rector", "Mes OS 412", "high gain amp", "low"),
    "Line6Doom": AmpInfo("Line 6 original (doom)", "Mes Rector", "Mes OS 412", "high gain amp", "low"),
    "Line6Epic": AmpInfo("Line 6 original (high gain)", "Mes Rector", "Mes OS 412", "high gain amp", "low"),
    "Line6Fatality": AmpInfo("Line 6 original (high gain)", "Mes Rector", "Mes OS 412", "high gain amp", "low"),
    "Line6Badonk": AmpInfo("Line 6 original (high gain)", "Mes Rector", "Mes OS 412", "high gain amp", "low"),
    "Line6Oblivion": AmpInfo("Line 6 original (high gain)", "Mes Rector", "Mes OS 412", "high gain amp", "low"),
    "Line6Kinetic": AmpInfo("Line 6 original (high gain)", "Mes Rector", "Mes OS 412", "high gain amp", "low"),
    "Line6Voltage": AmpInfo("Line 6 original (high gain)", "Mes Rector", "Mes OS 412", "high gain amp", "low"),
    "Line6Elmsley": AmpInfo("Line 6 original (British lead)", "Fryman HB", "Fryman 412", "Marshall", "low"),
}

# Helix cab name keywords -> SORAN stock cab. Matched against the model's display name (works for legacy
# HD2_Cab* and HD2_CabMicIr_* ids alike). First match wins.
CAB_KEYWORDS: list[tuple[str, str]] = [
    ("Blue Bell", "Voxy 212"), ("Silver Bell", "Voxy 212"), ("Match", "Voxy 212"), ("Interstate", "Voxy 212"),
    ("US Deluxe", "Deluxe 112"), ("Fullerton", "Deluxe 112"), ("Grammatico", "Deluxe 112"),
    ("Double C12N", "Twin 212"), ("Mail C12Q", "Twin 212"), ("US Princess", "Prince 112"),
    ("Small Tweed", "Tweed 110"), ("Tweed P10R", "Bassguy 410"), ("US Super", "Bassguy 410"),
    ("Jazz Rivet", "Jazz 212"), ("Greenback", "Mar G12M 412"), ("1960", "Mar G12M 412"),
    ("WhoWatt", "Mar G12M 412"), ("Brit V30", "Mar V30 412"), ("Mandarin", "Mar V30 412"),
    ("Blackback", "Mar G12M 412"), ("Cartog", "Mar G12M 412"), ("MOO", "Mar G12M 412"),
    ("Cali V30", "Mes OS 412"), ("XXL", "Mes OS 412"), ("Uber", "Mes OS 412"),
    ("Cali IV", "Mes EV 112"), ("Cali EXT", "Mes EV 112"), ("Open Cast", "Prince 112"), ("Open Cream", "Deluxe 112"),
    ("SoloLead", "SLO 412"), ("Soup Pro", "Tweed 110"), ("Epicenter", "Mes EV 112"),
]

# Helix cab "@mic" index (legacy cabs: 0 57 Dyn, 1 409 Dyn, 2 421 Dyn, 3 30 Dyn, 4 20 Dyn, 5 121 Ribbon,
# 6 160 Ribbon, 7 4038 Ribbon, 8 414 Cond, 9 84 Cond, 10 67 Cond, 11 87 Cond, 12 47 Cond, 13 112 Dyn,
# 14 12 Dyn, 15 7 Dyn) -> SORAN MIC name (E906, M160, MD421, R121, SM57, SM58, SM7B, U47).
LEGACY_MIC: dict[int, str] = {
    0: "SM57", 1: "E906", 2: "MD421", 3: "SM58", 4: "SM57", 5: "R121", 6: "M160", 7: "R121",
    8: "U47", 9: "U47", 10: "U47", 11: "U47", 12: "U47", 13: "SM58", 14: "SM58", 15: "SM7B",
}

# Drives: Helix model id -> (SORAN OD/FX model name, real pedal, confidence, param map {soran: helix})
DRIVES: dict[str, tuple[str, str, str, dict]] = {
    "HD2_DistScream808": ("TS9", "Ibanez TS808", "high", {"DRIVE": "Gain", "TONE": "Tone", "LEVEL": "Level"}),
    "HD2_DM4Screamer": ("TS9", "Ibanez TS808", "high", {"DRIVE": "Drive", "TONE": "Tone", "LEVEL": "Output"}),
    "HD2_DM4TubeDrive": ("TS9", "Chandler Tube Driver", "low", {"DRIVE": "Drive", "TONE": "Treble", "LEVEL": "Output"}),
    "HD2_DistMinotaur": ("Klone", "Klon Centaur", "high", {"DRIVE": "Gain", "TONE": "Tone", "VOLUME": "Level"}),
    "HD2_DistCompulsiveDrive": ("BD2", "Fulltone OCD", "low", {"GAIN": "Gain", "TONE": "Tone", "LEVEL": "Level"}),
    "HD2_DistTeemah": ("BD2", "Paul Cochrane Timmy", "medium", {"GAIN": "Gain", "TONE": "Treble", "LEVEL": "Level"}),
    "HD2_DistKinkyBoost": ("Boost RC", "Xotic EP Booster", "medium", {"GAIN": "Drive", "VOLUME": "Boost"}),
    "HD2_DistVitalBoost": ("Boost RC", "Xotic RC Booster", "medium", {"VOLUME": "Boost"}),
    "HD2_DistHorizonDrive": ("BD2", "Horizon Precision Drive", "low", {"GAIN": "Drive", "TONE": "Bright", "LEVEL": "Level"}),
    "HD2_DistStuporOD": ("BD2", "Boss SD-1", "medium", {"GAIN": "Drive", "TONE": "Tone", "LEVEL": "Level"}),
    "HD2_DistTopSecretOD": ("Klone", "DOD OD-250", "low", {"DRIVE": "Gain", "VOLUME": "Level"}),
    "HD2_DistHeirApparent": ("BD2", "Analogman Prince of Tone", "medium", {"GAIN": "Gain", "TONE": "Tone", "LEVEL": "Level"}),
    "HD2_DistToneSovereign": ("BD2", "Analogman King of Tone", "medium", {"GAIN": "Gain 1", "TONE": "Tone 1", "LEVEL": "Level 1"}),
    "HD2_DistDhyanaDrive": ("Klone", "Hermida Zendrive", "low", {"DRIVE": "Gain", "TONE": "Tone", "VOLUME": "Level"}),
    "HD2_DistValveDriver": ("Klone", "Chandler Tube Driver", "low", {"DRIVE": "Gain", "VOLUME": "Level"}),
    "HD2_DistKWB": ("BD2", "Benadrian Kingsley", "low", {"GAIN": "Gain", "LEVEL": "Level"}),
    "HD2_DistVerminDist": ("Ratt2", "ProCo RAT", "high", {"DIST": "Gain", "FILTER": "Filter", "VOLUME": "Level"}),
    "HD2_DM4ClassicDistortion": ("DS1", "Boss DS-1", "high", {"GAIN": "Drive", "TONE": "Treble", "VOLUME": "Output"}),
    "HD2_DistTriangleFuzz": ("Muff", "Electro-Harmonix Big Muff Pi", "high", {"SUSTAIN": "Sustain", "TONE": "Tone", "VOLUME": "Level"}),
    "HD2_DM4FuzzPi": ("Muff", "Electro-Harmonix Big Muff Pi", "high", {"SUSTAIN": "Drive", "TONE": "Treble", "VOLUME": "Output"}),
    "HD2_DistArbitratorFuzz": ("Face Fuzz", "Arbiter Fuzz Face", "high", {"GAIN": "Fuzz", "OUTPUT": "Level"}),
    "HD2_DM4FacialFuzz": ("Face Fuzz", "Arbiter Fuzz Face", "high", {"GAIN": "Drive", "OUTPUT": "Output"}),
    "HD2_DistHedgehogD9": ("Cruncher", "MAXON SD-9", "low", {"GAIN": "Gain", "TONE": "Tone", "VOLUME": "Level"}),
    # Added after the real-preset test (tests/real_presets.py); "based on" from Line 6's model list.
    "HD2_DistDeezOneVintage": ("DS1", "Boss DS-1 (Made in Japan)", "high", {"GAIN": "Drive", "TONE": "Tone", "VOLUME": "Level"}),
    "HD2_DistDeezOneMod": ("DS1", "Boss DS-1 (Keeley mod)", "medium", {"GAIN": "Drive", "TONE": "Tone", "VOLUME": "Level"}),
    "HD2_DM4Line6Distortion": ("DS1", "Line 6 original distortion", "low", {"GAIN": "Drive", "VOLUME": "Output"}),
    "HD2_DM4HeavyDistortion": ("DS1", "Boss MT-2 Metal Zone", "low", {"GAIN": "Drive", "VOLUME": "Output"}),
    "KillerZ": ("DS1", "Boss MT-2 Metal Zone", "low", {"GAIN": "Dist"}),
    "HD2_DistSwedishChainsaw": ("DS1", "Boss HM-2 Heavy Metal", "low", {"GAIN": "Drive", "VOLUME": "Level"}),
    "HD2_DistLegendaryDrive": ("DS1", "Carvin VLD1 Legacy Drive", "low", {"GAIN": "Drive", "VOLUME": "Volume"}),
    "HD2_DistRatatouilleDist": ("Ratt2", "ProCo RAT", "high", {"DIST": "Gain", "FILTER": "Filter", "VOLUME": "Level"}),
    "HD2_DistVitalDist": ("Ratt2", "EarthQuaker Life (distortion side)", "low", {"DIST": "Gain", "FILTER": "Filter", "VOLUME": "Level"}),
    "HD2_DistRamsHead": ("Muff", "Electro-Harmonix Big Muff Pi (Ram's Head)", "high", {"SUSTAIN": "Sustain", "TONE": "Tone", "VOLUME": "Level"}),
    "HD2_DistDarkDoveFuzz": ("Muff", "Electro-Harmonix Russian Big Muff", "high", {"SUSTAIN": "Sustain", "TONE": "Tone", "VOLUME": "Level"}),
    "HD2_DistBallisticFuzz": ("Muff", "Euthymia ICBM Fuzz", "low", {"SUSTAIN": "Sustain", "TONE": "Tone", "VOLUME": "Level"}),
    "HD2_DM4JumboFuzz": ("Face Fuzz", "Vox Tone Bender", "medium", {"GAIN": "Drive", "OUTPUT": "Output"}),
    "HD2_DistPocketFuzz": ("Face Fuzz", "Jordan Boss Tone", "low", {"GAIN": "Drive", "OUTPUT": "Level"}),
    "HD2_DM4BuzzSaw": ("Face Fuzz", "Maestro Fuzz-Tone", "low", {"GAIN": "Drive", "OUTPUT": "Output"}),
    "HD2_DistTycoctaviaFuzz": ("Face Fuzz", "Tycobrahe Octavia (no octave on SORAN)", "low", {"GAIN": "Fuzz", "OUTPUT": "Level"}),
    "HD2_DM4OctaveFuzz": ("Face Fuzz", "Tycobrahe Octavia (no octave on SORAN)", "low", {"GAIN": "Drive", "OUTPUT": "Output"}),
    "HD2_DM4SubOctFuzz": ("Face Fuzz", "PAiA Roctave Divider (no sub-octave on SORAN)", "low", {"GAIN": "Drive", "OUTPUT": "Output"}),
    "HD2_DistIndustrialFuzz": ("Face Fuzz", "Z.Vex Fuzz Factory", "low", {"GAIN": "Drive", "OUTPUT": "Level"}),
    "HD2_DistThrifterFuzz": ("Face Fuzz", "Line 6 original fuzz", "low", {"GAIN": "Drive", "OUTPUT": "Level"}),
    "HD2_DistWringerFuzz": ("Face Fuzz", "Boss FZ-2 (modded)", "low", {"GAIN": "Gain", "OUTPUT": "Level"}),
    "HD2_DistXenomorphFuzz": ("Face Fuzz", "Subdecay Harmonic Antagonizer", "low", {"GAIN": "Gain", "TONE": "Tone", "OUTPUT": "Level"}),
    "HD2_DistDerangedMaster": ("Boost AC", "Dallas Rangemaster treble booster", "low", {"GAIN": "Drive", "VOLUME": "Level", "BASS": "Bass", "TREBLE": "Treble"}),
    "HD2_DistPrizeDrive": ("TS9", "Nobels ODR-1", "medium", {"DRIVE": "Drive", "TONE": "Spectrum", "LEVEL": "Level"}),
    "HD2_DM4ColorDrive": ("TS9", "Colorsound Overdriver", "low", {"DRIVE": "Drive", "LEVEL": "Output"}),
    "HD2_DM4Line6Drive": ("TS9", "Colorsound Overdriver (modded)", "low", {"DRIVE": "Drive", "LEVEL": "Output"}),
    "HD2_DistAlpacaRouge": ("TS9", "Way Huge Red Llama", "low", {"DRIVE": "Drive", "LEVEL": "Volume"}),
    "HD2_DM4Overdrive": ("Klone", "DOD Overdrive/Preamp 250", "low", {"DRIVE": "Drive", "VOLUME": "Output"}),
    "HD2_DistClawthornDrive": ("BD2", "Wounded Paw Battering Ram (overdrive side; no fuzz side on SORAN)", "low", {"GAIN": "ODGain", "TONE": "ODTone", "LEVEL": "ODLevel"}),
}

COMPRESSORS: dict[str, tuple[str, str, str]] = {
    # Helix id -> (SORAN OD/FX comp model, real pedal, confidence)
    "HD2_DM4RedComp": ("Red Comp", "MXR Dyna Comp", "high"),
    "HD2_CompressorRedSqueeze": ("Red Comp", "MXR Dyna Comp", "high"),
    "HD2_CompressorDeluxeComp": ("Red Comp", "Line 6 original", "medium"),
    "HD2_DM4BlueComp": ("RS Comp", "Boss CS-1", "medium"),
    "HD2_DM4BlueCompTreb": ("RS Comp", "Boss CS-1 (treble)", "medium"),
    "HD2_CompressorKinkyComp": ("RS Comp", "Xotic SP Compressor", "medium"),
    "HD2_CompressorRochesterComp": ("RS Comp", "Ashly CLX-52", "low"),
    "HD2_CompressorLAStudioComp": ("RS Comp", "Teletronix LA-2A", "low"),
    "HD2_Compressor3BandComp": ("RS Comp", "Line 6 original (multiband)", "low"),
    "HD2_CompressorOptoComp": ("RS Comp", "Ampeg Opto Comp", "low"),
    "HD2_DM4TubeComp": ("RS Comp", "Teletronix LA-2A", "low"),
    "HD2_DM4VettaComp": ("RS Comp", "Line 6 original", "low"),
    "HD2_DM4VettaJuice": ("RS Comp", "Line 6 original", "low"),
    "HD2_DM4BoostComp": ("Red Comp", "MXR Micro Amp", "low"),
}

# Modulation: keyword in Helix name -> SORAN MOD model
MOD_KEYWORDS: list[tuple[str, str]] = [
    ("Vibe", "Uni Vibe"), ("Univibe", "Uni Vibe"), ("Trem", "Tremolo"), ("Bias", "Tremolo"),
    ("Phase", "Phaser 90"), ("Phaser", "Phaser 90"), ("Flang", "Flanger"), ("Vibrato", "Vibrato"),
    ("Detune", "Detune"), ("Double Take", "Detune"), ("Dimension", "Stereo Chorus"),
    ("Trinity", "Stereo Chorus"), ("Tri Chorus", "Stereo Chorus"), ("4-Voice", "Stereo Chorus"),
    ("70s Chorus", "Chorus-1"), ("Analog Chorus", "Chorus-1"), ("PlastiChorus", "Chorus-2"),
    ("Chorus", "Chorus-1"), ("Rotary", "Uni Vibe"),
]

# Delay: keyword in Helix name -> SORAN DELAY model
DELAY_KEYWORDS: list[tuple[str, str]] = [
    ("Reverse", "Reverse Delay"), ("Ping Pong", "Pan Delay"), ("Dual", "Pan Delay"), ("Crisscross", "Pan Delay"),
    ("Tape", "Tape Delay"), ("Cosmos", "Tape Delay"), ("Multi-Head", "Tape Delay"), ("Transistor", "Tape Delay"),
    ("Tube Echo", "Tape Delay"), ("Echo Platter", "Tape Delay"),
    ("Mod/Chorus", "Mod Delay"), ("Adriatic", "Mod Delay"), ("w/Mod", "Mod Delay"), ("Heliosphere", "Mod Delay"),
    ("Bucket", "Analog Delay"), ("Elephant", "Analog Delay"), ("Analog", "Analog Delay"),
    ("Vintage Digital", "Digital Delay"), ("Simple", "Digital Delay"), ("Digital", "Digital Delay"),
    ("Ducked", "Digital Delay"), ("Multitap", "Digital Delay"), ("Lo Res", "Digital Delay"),
]

# Reverb: keyword in Helix name -> SORAN REVERB model
REVERB_KEYWORDS: list[tuple[str, str]] = [
    ("Shimmer", "Shimmer"), ("Plateaux", "Shimmer"), ("Glitz", "Hall"), ("Ganymede", "Hall"),
    ("Searchlights", "Hall"), ("Cave", "Hall"), ("Octo", "Shimmer"), ("Particle", "Hall"),
    ("Hall", "Hall"), ("Double Tank", "Hall"), ("Chamber", "Room"), ("Room", "Room"), ("Tile", "Room"),
    ("Plate", "Plate"), ("Spring", "Spring"), ("Hot Springs", "Spring"), ("Ducking", "Damp"),
    ("Echo", "Hall"), ("Bloom", "Hall"), ("Ambience", "Room"), ("Nonlinear", "Room"),
]


def keyword_lookup(name: str, table: list[tuple[str, str]]) -> Optional[str]:
    low = name.lower()
    for kw, target in table:
        if kw.lower() in low:
            return target
    return None


def amp_key(model_id: str) -> Optional[str]:
    for pre in ("HD2_Amp", "HD2_Preamp"):
        if model_id.startswith(pre):
            return model_id[len(pre):]
    return None
