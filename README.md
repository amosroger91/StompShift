# hlx2soran — Helix `.hlx` → SORAN Dual Stomp preset converter

Converts Line 6 Helix / HX Stomp / HX Effects presets into SORAN Dual Stomp (Lite) presets, swaps the
Helix amp for a NAM capture of the real amp it models, keeps a local library of song presets, and installs
them on the pedal over USB-MIDI.

Built on (not reinventing) these open-source projects:

| Project | Used for | License |
|---|---|---|
| [open-stomp-lib](https://github.com/JackMechem/open-stomp-lib) 0.7.1 (Python wheel) | pedal protocol, sync, preset records, `save_preset`, NAM→pedal conversion, user-slot upload/read-back | MIT/Apache-2.0 |
| [open-stomp-manager](https://github.com/JackMechem/open-stomp-manager) | `.ospreset` file format (import/export/backup); official-app display tables recovered by its static analysis | MIT/Apache-2.0 |
| [helix-viewer](https://github.com/adman234/helix-viewer) | Helix model database (677 models, parameter ranges/units) → `data/helix_models.json` | MIT |
| [m-vave-tankG-codec](https://github.com/Mekuze44/m-vave-tankG-codec) | reviewed: a 21-byte codec for a different pedal (M-VAVE Tank-G); not reusable for SORAN, but a model for adding more device backends | — |

## Usage

```powershell
# in this folder; needs Python 3.10+ and open-stomp-lib 0.7.1
python -m hlx2soran backup                     # read-only full pedal backup
python -m hlx2soran parse  FILE.hlx
python -m hlx2soran captures FILE.hlx           # NAM candidates (pedal slots, local files, TONE3000)
python -m hlx2soran convert FILE.hlx --song "So Will I (100 Billion X)" --artist "Hillsong UNITED" --capture 1 --slot 99
python -m hlx2soran validate SLUG               # software-only checks
python -m hlx2soran install SLUG --slot 99 --approve-name "Boutique Bass"
python -m hlx2soran serve                       # web UI at http://127.0.0.1:8765
python -m pytest tests -q
```

`--snapshot N` picks a Helix snapshot (1-based); convert the same file once per snapshot to get e.g. verse and
lead presets. The official Stomp Manager must be closed while hlx2soran talks to the pedal (one program per MIDI port).

## Pipeline

```
.hlx ─ hlx.py ─▶ ordered blocks + snapshots ─ translate.py (+ helix_map.py) ─▶ SoranPatch + report
                                     │                                            │
                     nam_select.py ──┘ (pedal slot / local .nam / TONE3000)       ▼
                                                    soran.py: patch a 110-byte record the pedal sent
                                                                                  │
            library.py: presets/soran-library/<slug>/ {entry.json, source.hlx, report.md, *.ospreset, capture/}
                                                                                  │
                           validate.py (software)  ──▶  device_io.install_preset (guarded write + read-back)
```

- **Amp:** Helix model → real amp (Line 6 "based on") → NAM capture, or the closest stock SORAN amp. Every
  Helix guitar amp (94) is mapped; the test suite fails if a table names a model or parameter that doesn't exist.
- **One block per type:** the SORAN chain has exactly one OD/FX, AMP, CAB, MOD, DELAY, REVERB, GATE and EQ.
  Extra Helix blocks are reported as dropped (enabled blocks win over bypassed ones).
- **Order:** the used modules follow the Helix order; unused modules are switched off and keep their position.
- **Records** are never built from scratch: the converter patches a record the pedal sent, so unknown bytes survive.
- **Extensibility:** the device side is `soran.py` + `device_io.py`; a new target means a new pair with the same
  `SoranPatch`-style contract.

## Hardware tested (2026-12-06)

| | |
|---|---|
| USB | `JME STOMPBOX`, **VID 1FC9 / PID 8260** (composite: USB audio + MIDI). open-stomp documents 3962:2000 |
| Identity | firmware **V0.2.1**, model id `JME-01` (open-stomp is tested on V1.1.1) |
| Presets | 99 read; all decode with valid chains and in-catalogue models; all re-encode byte-identically |
| Writes | one preset and one user AMP slot installed and verified by read-back (command-line tool) |

Firmware V0.2.1 and the USB ID differ from what open-stomp-lib has tested. Back up before writing.
The command-line tool expects to sit two folders below a workspace holding `backups/soran/` (pedal backups) and
`presets/soran-library/` (local library). Both stay local and are never committed.

## Known limits (stated in every report)

- **Delay TIME**: the SORAN shows 0–100, not ms, and the raw→ms curve is unpublished. Until
  `data/soran_calibration.json` gets measured points, TIME assumes linear 0–100 = 0–1000 ms (**unverified**).
- **CAB LOW/HIGH CUT**: Hz from the official app's display tables (20–1000 Hz, 5–20 kHz, log); not yet
  measured acoustically.
- **EQ dB scale**: 50 = centre is documented; ±12 dB at the ends is assumed.
- Other knob values (mix, depth, rate, decay) are copied as their position within the Helix range.
- NAM: WaveNet/A2 models only (open-stomp has no LSTM/ConvNet support yet). The pedal plays an approximation
  (two 512-tap filters + fixed saturation), not the network itself.
- TONE3000 search needs your own API key (`TONE3000_API_KEY` or `config.json`), and the API terms apply.
- The official app's own preset file (`jmePreset`) is undocumented; output is `.ospreset` (Open Stomp Manager) or
  a direct install.

## Gain matching (clean vs edge of breakup)

A `.hlx` names the Helix amp model but not a NAM capture. The converter estimates how hard the preset drives the
amp from the amp's voicing range × Drive, Master breakup, enabled drives in front of the amp, and the snapshot name
(not the preset name). It sorts that estimate into clean, edge of breakup, crunch, high gain or saturated. Each
capture is measured as THD of 220 Hz sines at three levels, and candidates close to the target rank higher.
This is a heuristic: the CLI and the site print both numbers so you can judge.
`hlx2soran captures <file.hlx> --snapshot N` shows the target.

## Web version (GitHub Pages)

`web/site/` is a fully static site: the parser, translator, gain matching, NAM conversion (open-stomp-lib's
converter compiled to WebAssembly, `nam.wasm`) and pedal protocol (Web MIDI) run in the browser. Nothing is uploaded.

- **Run locally:** `python -m http.server 8790 --bind 127.0.0.1 --directory web/site`, then open
  http://127.0.0.1:8790 in Chrome or Edge. Web MIDI needs `https` or `localhost`. A `file://` page can't use Web MIDI.
- **Deploy:** `.github/workflows/pages.yml` runs the smoke test, then publishes `web/site` whenever `main`
  changes. In the repository settings, set Pages → Source to "GitHub Actions". Alternatively, copy `web/site/` to the root of
  any Pages repository; `.nojekyll` is included.
- **Rebuild** data + WASM after changing the Python tables or the Rust crate:
  `python web/build.py --toolchain stable-x86_64-pc-windows-gnu --vectors-from <folder of .hlx>`
  (needs Rust with the `wasm32-unknown-unknown` target; `web/wasm/sync_nam.py` re-copies the vendored nam module).
- **TONE3000 sign-in** (optional) needs a public OAuth client id registered for the site's URL: put it in
  `web/site/config.js` (`tone3000ClientId`). Secret keys are refused in the browser. Without an id, users load
  their own `.nam` files.
- **Tests:**
  - `node web/test/crosscheck.mjs`: JS vs Python on real presets (needs `.build/vectors.json` from `build.py`).
  - `node web/test/smoke.mjs`: golden synthetic preset. CI runs this one.
  - `node web/test/nam_check.mjs`: WASM vs Python NAM conversion.
  - `node web/test/pedal_readonly.mjs`: reads the connected pedal over MIDI through the site's code and
    compares against the newest backup. It is read-only and uses the JZZ npm package.
- **Not yet tested in a real browser with the pedal:** Web MIDI backup/install (the protocol code is the same
  one the Node read-only test uses). TONE3000 OAuth needs a registered client id. Optimised conversion takes
  several minutes in a browser; the quick mode takes about 25 s.

## Worship preset sources (researched 2026-12-06)

| Song | Free `.hlx` found? | Paid (not purchased) |
|---|---|---|
| So Will I (100 Billion X) | No | [PraiseCharts HX Stomp patch](https://www.praisecharts.com/songs/details/55316/so-will-i-100-billion-x-sheet-music/line-6-hx-stomp-patch), [PraiseCharts Helix patch](https://www.praisecharts.com/songs/details/55316/so-will-i-100-billion-x/line-6-helix-patch), [WorshipTutorials Helix patch ($7.99)](https://worshiptutorials.com/product/so-will-i-100-billion-x-hillsong-united-helix-patch/) |
| What a Beautiful Name | No | [PraiseCharts HX Stomp patch](https://www.praisecharts.com/songs/details/28816/what-a-beautiful-name-live-sheet-music/line-6-hx-stomp-patch) |
| Way Maker, Goodness of God | No song-specific free files found | general worship rigs: [MultiTracks (Sam Wittek)](https://www.multitracks.com/sounds/Sam-Wittek/HX-Stomp-Worship-Presets-HX-Stomp/), [Line 6 Marketplace Worship Bundle](https://shop-us.line6.com/marketplace/the-worship-bundle) |
| General worship / ambient (free, public) | Yes: [mattbreit/hxstomp](https://github.com/mattbreit/hxstomp) (`DIR_WorshipRig 2`, `The Edge`, `Ambient`, `Matthew 22_37`, …) | — |

Line 6 CustomTone (free, needs a Line 6 login) is the other legitimate free source: download there, then
`convert` the file. Third-party presets and captures stay local (`presets/soran-library/` is git-ignored) and
are never redistributed.
