# StompShift user guide

**[Open the live app →](https://amosroger91.github.io/StompShift/)**

StompShift runs entirely in your browser. Your presets, captures and pedal backups never leave your computer.

## The short version

1. **Plug in the pedal** by USB, close Stomp Manager, open StompShift in Chrome or Edge and click **Connect pedal**.
2. **Drop your `.hlx` preset** on the page. Drop a `.nam` capture of the amp too, if you have one.
3. **Click the preset you want to replace.**
4. **Click Replace.** Confirm the dialog, and you're done.

StompShift does the rest: it reads a full backup of the pedal (you can download it afterwards), converts the capture, writes the preset and reads it
back to check it.

## What you need

- **Chrome or Edge on a computer.** These browsers can talk to the pedal over USB (Web MIDI). Other browsers and
  phones can still convert a preset to a file. See [No pedal connected?](#no-pedal-connected).
- **A Helix preset (`.hlx`).** Export it from HX Edit (select the preset, then *Preset → Export Preset*). Works with
  Helix Floor / LT / Rack / Native, HX Stomp (XL), HX Effects and POD Go presets.
- **Optional: a NAM capture (`.nam`)** of the amp the preset uses. Without one, the pedal's closest built-in amp is
  used.

## Step by step

### 1. Connect the pedal

Click **Connect pedal** at the top right. The browser asks to "control and reprogram your MIDI devices": allow it.
StompShift only *reads* the pedal at this point. The status pill turns green when it has read all 99 presets.

If nothing is found, close Stomp Manager (only one program can use the pedal at a time) and unplug and replug the
USB cable.

### 2. Drop your files

Drop files on the big box, or anywhere on the page:

| File | What happens |
|---|---|
| `.hlx` | the preset to convert |
| `.nam` | a capture to use for the amp. Drop several and StompShift picks the best match. |
| `.ospreset` | a pedal backup, for working without the pedal |

You'll see a short summary:

- **Name on the pedal:** edit it if you like (16 characters).
- **Sound (snapshot):** shown if the Helix preset has several snapshots (verse, chorus, lead…). Each pedal preset holds
  one sound; convert the same file again with another snapshot for the other parts.
- **Amp:** the Helix amp, the real amp it's based on, how hard it's driven (clean, edge of breakup, crunch…), and what
  the pedal will use.
- **Effects:** what was carried over, and how many blocks were approximated or left out.

### 3. Pick the preset to replace

All 99 presets on the pedal are listed by name. Use the search box to find one, and click it.

### 4. Replace

The big button says exactly what will happen, for example *Replace P12 "Boutique Bass" with "So Will I"*. Click it and
confirm. StompShift then:

1. reads a **full backup** of the pedal (the first time in a session). It stays in the page: after the install,
   **Download full backup** and **Download the replaced preset** save it if you want it,
2. converts the capture for the pedal (about half a minute),
3. writes the capture into a user amp slot and the preset into the slot you picked,
4. **reads everything back** and checks it matches.

A green "Done" means the pedal holds exactly what was sent. The conversion is also saved to **My library**.

**To undo:** import the backup file with [Open Stomp Manager](https://github.com/JackMechem/open-stomp-manager).

## Changing what StompShift picked

Each choice is pre-filled, and you can change any of them:

### Amp → Change

- **Captures list:** your `.nam` files, captures already on the pedal, and TONE3000 results, ranked by how well the amp
  matches and how close the capture's gain is to the preset's. The gain of each file is measured by playing test tones
  through it. Click one to use it, or pick **Built-in SORAN amp**.
- **Add .nam files** or **Find captures on TONE3000:** download a capture there (respect its license) and add it.
  If the site has a TONE3000 client id configured, you can sign in and search without leaving the page.
- **Put the capture in:** which of the 10 user amp slots receives the capture. An empty one is chosen automatically.
  If all are full, choose which to replace; the confirm dialog names it.
- **Conversion quality:** *Fast* (about half a minute) or *Best* (several minutes, a closer fit).
  **Convert now** converts ahead of time, so the downloaded preset file includes the converted capture.

> Gain matching is a heuristic. Two captures labelled "edge of breakup" can still sound different. Trust your ears.

### Effects → Details

- Every Helix block, and whether it was **mapped**, **approximate** or **dropped**, with notes.
  - **Approximate** values marked *UNVERIFIED* (delay time, EQ dB) are ones whose scale on the pedal hasn't been
    measured yet.
  - **Dropped** blocks happen because the pedal has one of each block type (drive, amp, cab, mod, delay, reverb, gate,
    EQ) or no equivalent.
- The finished preset's settings and the safety checks.
- The original Helix signal chain.

### Song, artist and volume

Open this section to set the song and artist (used in the library and report) and the preset volume (0–100).

### Under the big button

- **Download preset file (.ospreset):** import it with Open Stomp Manager instead of installing directly.
- **Download report:** a Markdown summary of the conversion for your notes.
- **Save to my library:** keep this conversion in the browser (installs are saved automatically).

## No pedal connected?

Drop a backup `.ospreset` (made by StompShift's *Back up the whole pedal* or by Open Stomp Manager) together with
the `.hlx`. You can then pick the slot and **Download preset file** to import later with Open Stomp Manager.
The pedal's format has bytes no one has decoded yet, so StompShift always builds on a preset the pedal produced and
needs either the pedal or a backup.

## My library

At the bottom of the page. It lists everything you saved or installed, stored in this browser only (clearing site
data removes it).

- **Open:** loads an entry back.
- **Export / Import library:** move your library to another computer.
- **Back up the whole pedal:** downloads a full backup at any time.

## Finding presets for a song

- **Free:** [Line 6 CustomTone](https://line6.com/customtone/) (free Line 6 account) and community repositories such
  as [mattbreit/hxstomp](https://github.com/mattbreit/hxstomp).
- **Paid:** song-specific patches from worship chart and tutorial shops. If you buy one, convert it for your own pedal.
  Don't share the file or the converted preset.

See [preset sources](preset-sources.md).

## Troubleshooting

| Problem | Fix |
|---|---|
| **Connect pedal** is greyed out | Use Chrome or Edge on a computer. Safari, Firefox and phones can't talk to USB MIDI devices. |
| The permission prompt was blocked | Click the site icon left of the address bar, allow MIDI devices, reload. |
| Pedal not found | Close Stomp Manager, replug USB, click **Connect pedal** again. |
| "The pedal's MIDI port did not open", or the pedal is plugged in but never found (Windows) | The Windows MIDI service is hung, usually after the Virtual Pedal was closed (Windows bug). Install the [MIDI watchdog](../midi-watchdog/README.md) once and it is fixed automatically within a minute; without it, restart the *Windows MIDI Service* (`midisrv`) as administrator. |
| The result is red (read-back mismatch) | Don't power-cycle. Click **Re-read pedal**. If it still differs, restore the backup with Open Stomp Manager, and please open an issue. |
| The amp sounds brighter or darker than expected | Try *Best* conversion quality, or another capture of the same amp. |
| Delay times feel off | Delay time on the pedal isn't calibrated yet (marked UNVERIFIED). Set it by ear or with tap tempo. |

## Privacy

There are no accounts, analytics or uploads. The only network calls besides loading the page go to TONE3000, and only
if you sign in there.
