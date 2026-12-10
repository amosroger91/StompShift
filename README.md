<p align="center">
  <picture>
    <source srcset="web/site/assets/logo.png" media="(prefers-color-scheme: dark)">
    <img src="web/site/assets/logo-light.png" alt="StompShift" width="520">
  </picture>
</p>

<p align="center">
  <b>Turn Line 6 Helix / HX Stomp presets into SORAN Dual Stomp presets, with a matching NAM amp capture.</b><br>
  Runs entirely in your browser. Nothing is uploaded.
</p>

<p align="center">
  <a href="https://amosroger91.github.io/StompShift/"><b>▶ Live app</b></a> ·
  <a href="https://github.com/amosroger91/StompShift/releases/latest/download/StompShift-Virtual-Pedal.exe"><b>⬇ Virtual Pedal for Windows</b></a> ·
  <a href="https://amosroger91.github.io/StompShift/why.html">Why StompShift exists</a> ·
  <a href="docs/user-guide.md">User guide</a> ·
  <a href="docs/how-it-works.md">How it works</a> ·
  <a href="docs/cli.md">Command line</a> ·
  <a href="virtual-pedal/README.md">Virtual pedal</a> ·
  <a href="docs/development.md">Development</a>
</p>

<p align="center">
  <a href="https://github.com/amosroger91/StompShift/actions/workflows/pages.yml"><img src="https://github.com/amosroger91/StompShift/actions/workflows/pages.yml/badge.svg" alt="Pages deploy"></a>
  <a href="https://github.com/amosroger91/StompShift/actions/workflows/tests.yml"><img src="https://github.com/amosroger91/StompShift/actions/workflows/tests.yml/badge.svg" alt="Tests"></a>
  <img src="https://img.shields.io/badge/status-beta-yellow" alt="Beta">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-orange" alt="MIT license"></a>
</p>

---

> **Beta.** StompShift is tested on one pedal (firmware V0.2.1) and against a protocol simulator. The browser
> install path has not yet been run on real hardware. It backs up first and verifies every write, but keep your own
> backup and check the result on the pedal.

<p align="center">
  <img src="docs/images/stompshift-preset.png" alt="StompShift with a Helix preset loaded: amp match, effects summary and the slot picker" width="860">
</p>

## Why it exists

StompShift was built in service of Jesus Christ, for small churches.

Getting a specific worship guitar tone has meant boutique amps and pedalboards costing thousands of dollars, or a
Line 6 Helix at around $1,300 to $1,800. Most small churches can't spend that. There are thousands of Helix presets
online, with worship tones for nearly every song a church sings, but they only helped people who owned a Helix.

The SORAN Dual Stomp costs about $70. The hope behind StompShift is that a small church can buy one and still use
that whole internet full of Helix presets, so the person serving on guitar spends less time and money chasing a
tone and more time leading people in worship.

<p align="center">
  <img src="docs/images/cost-chart.png" alt="Chart: a traditional amp rig about $7,458, a Line 6 Helix about $1,500, a SORAN Dual Stomp with StompShift about $70" width="640">
</p>

> “Whatever you do, in word or in deed, do all in the name of the Lord Jesus, giving thanks to God the Father
> through him.” (Colossians 3:17, WEB)

Read the whole story, with cost charts, places to find worship Helix presets (free and paid) and Scripture on making
music for God: **[Why StompShift exists](https://amosroger91.github.io/StompShift/why.html)**
([source](web/site/why.html)).

## What it does

Plenty of song-specific guitar presets exist for Line 6 Helix and HX Stomp. The SORAN Dual Stomp (Lite) is a much
cheaper pedal that plays NAM captures, but nothing reads Helix presets for it. StompShift bridges the two:

1. **Reads your `.hlx` file.** It accepts presets from Helix Floor / LT / Rack / Native, HX Stomp (XL),
   HX Effects and POD Go, including snapshots.
2. **Finds the real amp.** Every Helix guitar amp model (94 of them) is mapped to the real amp it is based on.
3. **Matches a NAM capture.** It ranks your own `.nam` files, or TONE3000 captures, by amp match *and by gain*.
   A clean Vox preset gets a clean Vox capture, not a crunch one.
4. **Translates every block** to the pedal's closest equivalent: drive, amp, cab, modulation, delay, reverb, gate
   and EQ. A report lists every difference, every dropped block and every value that is approximate.
5. **Writes a preset.** You can download an `.ospreset` for
   [Open Stomp Manager](https://github.com/JackMechem/open-stomp-manager), or install straight onto the pedal over
   USB from Chrome or Edge.

## Virtual Pedal: try it, and test it end to end

**[⬇ Download the Virtual Pedal for Windows](https://github.com/amosroger91/StompShift/releases/latest/download/StompShift-Virtual-Pedal.exe)**
(free, Windows 11 x64).

<p align="center">
  <img src="docs/images/virtual-pedal.png" alt="The StompShift Virtual Pedal: a white two-footswitch modeler with a colour screen, module buttons and an expression pedal" width="860">
</p>

The Virtual Pedal is an emulator of the SORAN Dual Stomp. It appears to Windows as a real USB-MIDI device
(`STOMPBOX (StompShift virtual)`) and speaks the pedal's protocol, with a clickable pedal and a working screen.
StompShift, in Chrome or Edge, connects to it exactly as it connects to the real pedal.

- **Try before you buy.** Go through the whole flow (connect, pick a slot, replace) without owning the pedal.
- **Test end to end without risking a pedal.** Backup, NAM capture upload, preset write, read-back and rollback all
  run over real Windows MIDI against the emulator. Its fault switches (frozen pedal, dropped acknowledgement,
  corrupted read-back, ignored writes) prove that StompShift's safety checks catch each failure. The scripts in
  [`virtual-pedal/test`](virtual-pedal/test) run the same install against it from the command line.
- **Honest limits.** It makes no sound, so it can't tell you how a tone will sound, and it can't reproduce quirks of
  the real firmware. Its presets are synthetic until you load a backup of a real pedal.

[More about the Virtual Pedal](virtual-pedal/README.md).

## Quick start

<p align="center">
  <img src="docs/images/stompshift-site.png" alt="The StompShift start page: drop a Helix preset, or try a sample" width="860">
</p>

1. Plug in the pedal, close Stomp Manager, and open the **[live app](https://amosroger91.github.io/StompShift/)** in
   Chrome or Edge. Click **Connect pedal**.
2. Drop your `.hlx` preset on the page. Drop a `.nam` capture of the amp too, if you have one.
3. Click the preset you want to replace.
4. Click **Replace** and confirm.

StompShift backs up the pedal, converts the capture, writes the preset and reads it back to check it. Every choice it
made for you can be changed inline. The [user guide](docs/user-guide.md) covers those options and working without
the pedal.

## Safety first

Writing to a pedal you rely on on Sunday morning should be boring and reversible. StompShift is built that way:

- **Connecting only reads.** Nothing is written until you click *Replace* and confirm.
- **You see exactly what changes.** The button and the confirm dialog name the preset slot being replaced and, if a
  capture is uploaded, the user amp slot it goes into.
- **A full backup comes first.** It is read before the first write of a session, and the target slot is read again
  right before writing. Nothing is downloaded automatically: after the install, buttons let you download both backups.
- **The pedal is checked before writing.** If a slot's name no longer matches what you confirmed, nothing is written.
- **Everything is verified.** Each write is read back and compared bit for bit; uploaded captures are read back too.
- **Failures roll back.** If a write or its read-back fails, StompShift restores the old preset and the old capture,
  checks that too, and tells you whether the pedal is exactly as before.
- **Shared captures are flagged.** If other presets use the user amp slot a capture would overwrite, they are named
  and you must approve them, or nothing is written.
- **No guessing from stale data.** If the pedal doesn't answer a read, StompShift stops instead of using old values,
  and a backup that misses anything is refused.
- **Unknown bytes survive.** Presets are never built from scratch: StompShift edits a record the pedal itself
  sent, so settings it doesn't understand are kept.
- **Nothing dangerous at all.** It never flashes firmware or factory-resets the pedal.

## Tested: objective results

What is measured and against what. Nothing here is a listening test: these check that StompShift picks the right
amp, the right gain and a valid pedal preset, not how the result sounds.

**Against Line 6's own list** ([`tests/accuracy.py`](tests/accuracy.py), run in CI)

| Check | Result |
|---|---|
| Helix amp → real amp it is based on, vs Line 6's published "based on" list | **109/109** (100%) |
| Gain target at Line 6's default amp settings lands in the expected clean / crunch / high-gain band | **111/111** (100%) |
| Capture choice: the right amp's capture is picked from a pool of 110 capture names (synthetic names) | **110/110** (100%) |
| Same, on a held-out pool of names written after the scoring was frozen (synthetic names) | **110/110** (100%) |
| Of those right-amp picks, the gain is within tolerance of the target (tuning pool) | 88/88 |
| Of those right-amp picks, the closest-gain capture of that amp in the pool (held-out pool) | 82/83 |

**On 229 real presets by other people** ([`tests/real_presets.py`](tests/real_presets.py)), from 12 public
GitHub repositories. They are not included here because they belong to their authors; point the script at any
folder of `.hlx` files.

| Check | Result |
|---|---|
| Presets parsed | **229/229** (100%) |
| Amp blocks mapped to a real amp (the one miss is a mic preamp, not a guitar amp) | **245/246** (99.6%) |
| Preset × snapshot conversions producing a valid 110-byte pedal record that round-trips | **422/422** (100%) |
| Snapshot gain order: where authors named snapshots *Clean*, *Rhythm*, *Lead*…, the gain target (computed without the name) follows that order | **20/20** decided pairs (2 ties) |
| Helix blocks the pedal could hold that were converted | **2550/2616** (97.5%) |
| JavaScript site vs Python tool, same output on every real preset × snapshot (848 cases) | **30,678/30,678** checks |

About a third of all Helix blocks (34.6%) can't make the trip. That is mostly the pedal, not the converter: 18.6%
are a second block of a type the pedal holds only one of (a second delay, say), and 14.3% are types the pedal
doesn't have (volume/pan, pitch, wah, send/return, filter). Only 1.7% are blocks with no close SORAN model, such as
bass DI pedals, ring modulators, bitcrushers and IR blocks whose WAV isn't inside the `.hlx`. Every one is listed in
the report.

Run them yourself:

```
python tests/accuracy.py [--holdout] [-v]
python tests/real_presets.py <folder-with-.hlx-files> [-v]
python -m pytest tests
node web/test/crosscheck.mjs
```

## Honest limits

- The pedal has **one block per type**. Extra Helix blocks (a second delay, say) are dropped and listed in the report.
- **Delay time and EQ dB scales** on the pedal are not yet measured. Those values are marked *UNVERIFIED*.
- **Gain matching is a heuristic.** Both numbers are shown so you can judge, but trust your ears.
- **NAM on the pedal is an approximation.** Only WaveNet models are supported, and the pedal plays two 512-tap
  filters plus fixed saturation, not the full network.
- **The Web MIDI install path is new.** It follows the same guarded sequence as the command-line tool, which has
  been tested on hardware. The browser path itself has not been run on a pedal yet. Check the read-back result it
  shows.

More detail: [How it works → Limits](docs/how-it-works.md#limits).

## Compatibility

| | Status |
|---|---|
| **Source presets** | Helix Floor / LT / Rack / Native, HX Stomp, HX Stomp XL, HX Effects, POD Go (`.hlx`, snapshots included) |
| **Target pedal** | SORAN Dual Stomp Lite, firmware V0.2.1: read, backup, CLI install tested on hardware; browser install untested |
| Other SORAN / JOYO firmware | untested; open-stomp-lib targets V1.1.1 (USB `3962:2000`) |
| **Browsers** (pedal over USB) | Chrome, Edge (desktop, Web MIDI with SysEx). Firefox and Safari: download `.ospreset` only |
| **NAM captures** | WaveNet `.nam` models. Other architectures (LSTM, …): not supported |
| **Virtual pedal** | Windows 11 24H2/25H2 x64 with Windows MIDI Services |
| **Command line** | Python 3.9+ with open-stomp-lib 0.7.1 (Windows tested) |

## Hardware tested

| | |
|---|---|
| Pedal | SORAN Dual Stomp Lite, USB name `JME STOMPBOX`, VID `1FC9` / PID `8260`, firmware **V0.2.1** |
| Read | 99 presets read; all decode with valid chains and re-encode byte-identically |
| Write | preset and user amp slot installed and verified by read-back (command-line tool) |

open-stomp-lib was tested on firmware V1.1.1 and USB ID `3962:2000`, so this unit differs from theirs. Other
firmware versions may behave differently. Always keep a backup.

## Repository layout

```
web/site/        the static web app (what GitHub Pages serves)
  js/            parser, translator, gain matching, pedal protocol, TONE3000 client, UI
  nam.wasm       NAM → pedal converter (open-stomp-lib's, compiled to WebAssembly)
  data/          model database and mapping tables exported from the Python package
web/wasm/        Rust source for nam.wasm
web/test/        JS tests (smoke, simulator install scenarios, crosscheck against Python; all run in CI)
virtual-pedal/   the Virtual Pedal desktop app (ui/ simulator + screen, app/ C# host)
midi-watchdog/   Windows task that restarts a hung Windows MIDI service (fixes "pedal not found" after the Virtual Pedal)
web/build.py     regenerates data/ and nam.wasm from the Python package
stompshift/      the Python package and command-line tool (`python -m stompshift`)
tests/           Python tests
docs/            documentation
```

The Python package `stompshift` (formerly `hlx2soran`) is the command-line tool the web app was ported from.

## Credits

StompShift stands on these open-source projects:

| Project | Used for | License |
|---|---|---|
| [open-stomp-lib](https://github.com/JackMechem/open-stomp-lib) | SORAN USB-MIDI protocol, preset records, NAM → pedal conversion | MIT / Apache-2.0 |
| [open-stomp-manager](https://github.com/JackMechem/open-stomp-manager) | `.ospreset` file format, official-app display tables | MIT / Apache-2.0 |
| [helix-viewer](https://github.com/adman234/helix-viewer) | Helix model database (677 models, parameter ranges and units) | MIT |
| [Windows MIDI Services](https://github.com/microsoft/MIDI) | virtual USB-MIDI device for the Virtual Pedal (downloaded from Microsoft at first start if missing) | MIT |
| [TONE3000](https://www.tone3000.com) | optional NAM capture search (their API terms apply) | — |

See [web/site/LICENSES.md](web/site/LICENSES.md).

## License

[MIT](LICENSE). Third-party components keep their own licenses.

StompShift is not affiliated with or endorsed by Line 6, Yamaha Guitar Group, SORAN/JOYO or TONE3000. Helix, HX
Stomp and POD Go are trademarks of their owners and are named only to describe compatibility. Bring your own
presets. Don't redistribute paid preset packs.
