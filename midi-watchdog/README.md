# StompShift MIDI watchdog (Windows)

Keeps the Windows MIDI service usable so StompShift always finds the pedal.

## The problem it fixes

On current Windows 11 builds, closing a virtual MIDI device (the StompShift Virtual Pedal makes one) can leave the
*Windows MIDI Service* (`midisrv`) hung: Windows bug [microsoft/MIDI#1047](https://github.com/microsoft/MIDI/issues/1047).
While it is hung, nothing can open a MIDI port, the real pedal's included: StompShift says it can't find the
pedal, or **Connect pedal** times out, even though the pedal is plugged in and Windows lists it. `Restart-Service`
doesn't help (the service sits in "stop pending" forever), and every Virtual Pedal run also leaves a stale
"STOMPBOX (StompShift virtual)" device entry behind.

## What it does

A scheduled task, **StompShift MIDI watchdog**, runs `watchdog.ps1` as SYSTEM at startup and every minute:

1. If `midisrv` is stuck in "stop pending" / "start pending", or the Virtual Pedal asked for a restart, it ends
   `midisrv.exe` and starts the service again.
2. Otherwise it opens and closes every MIDI port in a child process (`probe.ps1`, sends nothing). If that hangs
   for 10 s, the service is wedged: it ends the probe and restarts the service.
3. It removes "StompShift virtual" MIDI device entries that are no longer present.

At most one restart per 90 s. Log: `%ProgramData%\StompShift\midi-watchdog\watchdog.log` (it also notes when
the list of MIDI ports changes).

The Virtual Pedal uses the watchdog when it is installed: it asks it for a restart instead of showing an admin
prompt, and asks it for a check when the Virtual Pedal closes, so the real pedal works again within seconds.

## Install / remove

```powershell
powershell -ExecutionPolicy Bypass -File midi-watchdog\install.ps1     # one administrator prompt
powershell -ExecutionPolicy Bypass -File midi-watchdog\uninstall.ps1
```

The scripts are copied to `%ProgramData%\StompShift\midi-watchdog`, writable only by administrators and SYSTEM.
Signed-in users can start the task and drop a restart request in its `requests` folder, so any local app can make
the MIDI service restart (which drops open MIDI connections for a moment). Nothing else is changed.
