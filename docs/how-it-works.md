# How StompShift works

## Pipeline

```
.hlx ──▶ parse (blocks in signal order + snapshots)
          │
          ├─▶ amp:  Helix model ─▶ real amp (Line 6 "based on") ─▶ NAM capture or closest built-in SORAN amp
          │          └─ gain target (clean … saturated) ─▶ rank captures by amp match + gain distance
          │
          └─▶ translate every block ─▶ SoranPatch + report (mapped / approximate / dropped, notes, warnings)
                                         │
              base record the pedal sent ┴─▶ patched 110-byte preset record ─▶ checks
                                                                               │
                         .ospreset file  ◀──────────────┬──────────────────────┘
                                                        ▼
                    Web MIDI install: backup ─▶ approvals checked on the pedal ─▶ capture upload + read-back
                                             ─▶ preset write ─▶ read-back
```

The browser app (`web/site/js/`) is a port of the Python package (`stompshift/`). A cross-check test runs both on
real presets and compares every record, report line and warning (341 checks).

## Amp mapping

- Every Helix guitar amp model (94) maps to the real amp Line 6 says it is based on, with a query used to find NAM
  captures of that amp and the closest of the SORAN's built-in amps.
- The model database (677 Helix models with parameter ranges and units) comes from
  [helix-viewer](https://github.com/adman234/helix-viewer).
- The test suite fails if a mapping names a model or parameter that doesn't exist.

## Gain matching

A `.hlx` names the Helix amp model, not a NAM capture, and the same amp can be captured clean or cranked. StompShift
estimates how hard the preset drives the amp and compares it with how hard each capture distorts.

**Preset (target):** a value from 0 (clean) to 1 (saturated), worked out from:

- the amp model's voicing range (a Fender-style clean platform vs a high-gain amp), scaled by the Drive knob
- Master volume breakup on non-master-volume-style amps
- drive pedals switched on in front of the amp
- a nudge from the snapshot name ("Clean", "Lead", …). The preset name is deliberately ignored: a preset called
  "The Edge" is not edge of breakup.

**Capture (measured):** 220 Hz sine waves at three levels (peak 0.05, 0.15 and 0.4) are played through the NAM
model, and the total harmonic distortion (THD) of the output is mapped onto the same 0–1 scale. Captures that
haven't been loaded are guessed from their name and marked *(guess)*.

| Class | Value |
|---|---|
| clean | < 0.20 |
| edge of breakup | < 0.42 |
| crunch | < 0.75 |
| high gain | < 0.90 |
| saturated | ≥ 0.90 |

Ranking adds a bonus that falls off with the distance between the two values (up to +8 for a close match, −6 for a
far one; guesses count 60%). StompShift auto-selects the top-ranked capture only if its name matches the amp.
Otherwise it keeps the built-in amp.

## NAM on the pedal

The SORAN doesn't run neural networks. open-stomp-lib's converter fits a NAM WaveNet model to two 512-tap filters
around a fixed saturation stage, which the pedal plays.

- StompShift compiles that converter (Rust) to WebAssembly (`web/site/nam.wasm`, about 560 KB) and runs it in a
  Web Worker.
- **Fast:** the converter's quick fit, about 25 s. Matches the native Python build to about 1e-7.
- **Best:** the optimised fit, several minutes. Its fit objective comes within about 1.3% of the native build.
- Only WaveNet models (including A2 / slimmable) are supported. LSTM and ConvNet captures are rejected with a
  message.

## Preset records

- A SORAN preset is a 110-byte record: module heads, per-module parameters, volume, chain order and a 16-character
  name.
- Some bytes are not understood, so StompShift never creates a record from scratch. It patches a record the pedal
  sent (from the connected pedal or a backup) and leaves unknown bytes untouched.
- The pedal has one block per type: OD/FX, AMP, CAB, MOD, DELAY, REVERB, GATE and EQ. Used modules follow the Helix
  order. Unused modules are switched off but keep their settings and position.
- Where the Helix has two blocks of one type, an enabled block wins over a bypassed one. The other is listed as
  dropped.

## Talking to the pedal

The protocol comes from [open-stomp-lib](https://github.com/JackMechem/open-stomp-lib), ported to JavaScript over Web
MIDI.

- **Messages:** SysEx `F0 00 21 7A 70 cmd dir payload F7`, with 8-in-7 bit packing.
- **Pacing:** one request in flight at a time. Each request waits for a reply or an ack (1 s timeout).
- **Saving a preset:** name, then record, then program change.
- **Uploading a user amp:** an info frame, then 136-byte chunks. The upload is verified by reading all frames back.

### Install guards (all in `web/site/js/pedal.js`)

1. The full backup (`backup()`) refuses to finish if any of the 99 presets or any user amp name or data could not
   be read, so a backup never silently misses something.
2. Before writing, the target preset, the user amp slot's name and its model data are read fresh from the pedal and
   kept as an undo record. If any of them can't be read, nothing is written. Cached values are never used: a read
   that gets no answer clears the cached value instead of keeping the old one.
3. The slot's current name on the pedal must equal the name the user confirmed, or nothing is written. The same
   applies to the user amp slot.
4. If other presets use the user amp slot a capture would overwrite, they are listed in the confirm dialog, and the
   install goes ahead only if exactly those presets were approved.
5. A capture that needs uploading must be converted first. Every upload frame must be acknowledged.
6. The capture upload must read back bit for bit (float bit patterns, no tolerance) before the preset is written.
7. The preset is read back after writing and compared byte for byte.
8. If anything fails after the first write, StompShift **rolls back**: it rewrites the old preset and the old capture
   from the undo record, reads both back, selects the original preset, and says whether the pedal is exactly as
   before or which part could not be restored (then restore the automatic backup with Open Stomp Manager).

Each guard and the rollback are exercised against the virtual pedal's fault switches by `web/test/sim_install.mjs`.

## Limits

- **Delay time:** the SORAN shows 0–100, not milliseconds, and the curve isn't published. StompShift assumes 0–100
  is 0–1000 ms, linear. Marked **UNVERIFIED**.
- **Cab low/high cut:** Hz values come from the official app's display tables (20–1000 Hz and 5–20 kHz, log scale).
  Not measured acoustically.
- **EQ:** 50 = 0 dB is documented. ±12 dB at the ends is assumed.
- **Other knobs** (mix, depth, rate, decay) keep their relative position within the Helix range.
- **Helix IR blocks** reference files that aren't inside the `.hlx`, so they're dropped.
- **Tested hardware:** firmware V0.2.1, USB ID `1FC9:8260`. open-stomp-lib was tested on V1.1.1.
- **Web MIDI install:** follows the same guarded sequence as the command-line tool, which was tested on hardware.
  The browser path itself hasn't been run against a pedal yet.
