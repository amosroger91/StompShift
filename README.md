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
  <a href="docs/user-guide.md">User guide</a> ·
  <a href="docs/how-it-works.md">How it works</a> ·
  <a href="docs/cli.md">Command line</a> ·
  <a href="docs/development.md">Development</a>
</p>

<p align="center">
  <a href="https://github.com/amosroger91/StompShift/actions/workflows/pages.yml"><img src="https://github.com/amosroger91/StompShift/actions/workflows/pages.yml/badge.svg" alt="Pages deploy"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-orange" alt="MIT license"></a>
</p>

---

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

## Quick start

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
- **A full backup comes first.** It downloads automatically before the first write of a session, and the target slot
  is saved again right before writing.
- **The pedal is checked before writing.** If a slot's name no longer matches what you confirmed, nothing is written.
- **Everything is verified.** Each write is read back and compared; uploaded captures are read back too.
- **Unknown bytes survive.** Presets are never built from scratch: StompShift edits a record the pedal itself
  sent, so settings it doesn't understand are kept.
- **Nothing dangerous at all.** It never flashes firmware or factory-resets the pedal.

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
web/test/        JS tests (smoke test runs in CI before every deploy)
web/build.py     regenerates data/ and nam.wasm from the Python package
hlx2soran/       the original Python package and command-line tool
tests/           Python tests
docs/            documentation
```

The Python package is still called `hlx2soran`. StompShift is the project and app name.

## Credits

StompShift stands on these open-source projects:

| Project | Used for | License |
|---|---|---|
| [open-stomp-lib](https://github.com/JackMechem/open-stomp-lib) | SORAN USB-MIDI protocol, preset records, NAM → pedal conversion | MIT / Apache-2.0 |
| [open-stomp-manager](https://github.com/JackMechem/open-stomp-manager) | `.ospreset` file format, official-app display tables | MIT / Apache-2.0 |
| [helix-viewer](https://github.com/adman234/helix-viewer) | Helix model database (677 models, parameter ranges and units) | MIT |
| [TONE3000](https://www.tone3000.com) | optional NAM capture search (their API terms apply) | — |

See [web/site/LICENSES.md](web/site/LICENSES.md).

## License

[MIT](LICENSE). Third-party components keep their own licenses.

StompShift is not affiliated with or endorsed by Line 6, Yamaha Guitar Group, SORAN/JOYO or TONE3000. Helix, HX
Stomp and POD Go are trademarks of their owners and are named only to describe compatibility. Bring your own
presets. Don't redistribute paid preset packs.
