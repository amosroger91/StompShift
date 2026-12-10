# StompShift Virtual Pedal

A free Windows desktop app that pretends to be a SORAN Dual Stomp Lite on USB, so you can try StompShift without
the hardware (for example before buying your first cheap modeler). It shows a clickable pedal with a working
screen, and it answers StompShift over a real USB-MIDI port, exactly as the pedal's documented protocol does.

**Download:** [StompShift-Virtual-Pedal.exe](https://github.com/amosroger91/StompShift/releases/latest/download/StompShift-Virtual-Pedal.exe)
(Windows 11 x64; unsigned, so SmartScreen may ask you to confirm).

![The Virtual Pedal](../docs/images/virtual-pedal.png)

StompShift was built for small churches that can't spend thousands on a tone:
[why StompShift exists](https://amosroger91.github.io/StompShift/why.html).

## What it does

- Creates a MIDI port named **STOMPBOX (StompShift virtual)**. StompShift in Chrome or Edge finds it with
  **Connect pedal** like the real pedal, reads its 99 presets and 10 user amps, makes its backup, uploads NAM
  captures and installs presets with the same safety checks and read-back.
- Shows on its screen what the pedal would load: preset number and name, amp and cab, effects, module chain.
- The pedal controls work: footswitches A/B change preset, the EDIT knob (mouse wheel or click) scrolls presets,
  the eight module buttons switch modules on and off (and report it to StompShift as the pedal does), SAVE keeps
  those changes in the current preset. G-EQ, SYS, the tuner and the MASTER knob are shown but not simulated.
- Side panels: preset list, user amps, load a real pedal backup (`.ospreset`) to mirror your own pedal, export its
  memory, fault switches (frozen pedal, dropped ack, corrupted read-back, ignored or garbled writes) to watch
  StompShift's safety checks and rollback, and a MIDI traffic log.

## What it does not do

It **makes no sound** and does not model the amps: it can't tell you how a tone sounds. It speaks only the
documented protocol, so it can't reproduce quirks of real firmware. Its 99 factory presets are synthetic until you
load a backup. It is not made by or affiliated with the pedal's maker.

## Requirements and first start

Windows 11 24H2/25H2 or later. The app needs Microsoft's **Windows MIDI Services** to create the USB-MIDI port. On
Windows 11 25H2 the service and its virtual-device transport are built in. If the app-facing SDK runtime is
missing, the app says so on first start and offers to install it: it downloads Microsoft's
*Windows MIDI Services Tools* installer (In-box Preview 16) from
[github.com/microsoft/MIDI](https://github.com/microsoft/MIDI/releases/tag/inbox-preview-16), checks its SHA-256
against the published one, and runs it. Windows asks you for administrator permission and Microsoft's installer
shows its own screens. Nothing is installed without your click.

The page also needs the Microsoft Edge WebView2 Runtime, which is part of Windows 11. If its registration is
broken, the app uses the newest installed runtime folder directly.

Data stays on your PC: `%LOCALAPPDATA%\StompShift\VirtualPedal` (pedal memory, page files, `log.txt`).

## Troubleshooting

- **"No USB port: the Windows MIDI service did not answer"**, or **the real pedal stops being found after the
  Virtual Pedal was closed**: closing a virtual MIDI device can hang the *Windows MIDI Service* (`midisrv`),
  Windows bug [microsoft/MIDI#1047](https://github.com/microsoft/MIDI/issues/1047), and a hung service blocks every
  MIDI port. Install the [MIDI watchdog](../midi-watchdog/README.md) once (one admin prompt): it restarts the
  service when it hangs and removes leftover virtual devices, and this app uses it instead of asking for admin
  permission. Without it the app offers to restart the service itself (admin prompt); `Restart-Service midisrv`
  alone does not work on a hung service.
- **StompShift says no pedal found**: make sure the app's status line says the port is open, then reload the
  StompShift page (Chrome lists MIDI ports when the page asks for MIDI access).
- If both the real pedal and the virtual one are connected, StompShift uses the real one.

## Build from source

```powershell
powershell -File virtual-pedal/build.ps1            # needs the .NET 10 SDK
.build\virtual-pedal\x64\StompShift-Virtual-Pedal.exe --selftest report.txt
powershell -File virtual-pedal/test/winmm_probe.ps1  # with the app running: asks it for version/product via WinMM
```

`build.ps1` fetches Microsoft's `Windows.Devices.Midi2` NuGet package (not on nuget.org) from the MIDI release
and checks its SHA-256. Layout: `ui/` is the page (the simulator `pedal-sim.js`, also used by
`web/test/sim_install.mjs`), `app/` the C# host (WebView2 window, virtual device, runtime setup). Releases are
built by `.github/workflows/virtual-pedal-release.yml` when a `virtual-pedal-v*` tag is pushed.
