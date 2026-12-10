# StompShift MIDI watchdog: keeps the Windows MIDI service (midisrv) usable. Run every minute as SYSTEM by the
# scheduled task install.ps1 creates. Each run:
#   1. If midisrv is stuck in "stop pending" / "start pending", or a restart was requested (requests\restart,
#      written by the Virtual Pedal when it sees the service hang), end midisrv.exe and start it again.
#   2. Otherwise open and close every MIDI port in a child process (probe.ps1). If that does not finish in
#      $ProbeSeconds, the service is wedged (Windows bug microsoft/MIDI#1047, triggered when a virtual MIDI device
#      is closed): end the probe, end midisrv.exe and start it again.
#   3. Remove leftover "STOMPBOX (StompShift virtual)" device entries that are no longer present (each Virtual
#      Pedal run registers one; Windows keeps them after it exits).
# A plain Restart-Service hangs forever on a wedged midisrv, which is why it is ended with Stop-Process.
param([int]$ProbeSeconds = 10, [int]$CooldownSeconds = 90)
$ErrorActionPreference = 'Continue'
$here = $PSScriptRoot
$logFile = Join-Path $here 'watchdog.log'
$stateFile = Join-Path $here 'last-restart.txt'
$request = Join-Path $here 'requests\restart'

function Log([string]$msg) {
  $line = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $msg
  Add-Content -Path $logFile -Value $line -Encoding UTF8
  $lines = Get-Content $logFile -ErrorAction SilentlyContinue
  if ($lines.Count -gt 1000) { $lines | Select-Object -Last 500 | Set-Content $logFile -Encoding UTF8 }
}

function Restart-Midisrv([string]$why) {
  if (Test-Path $stateFile) {
    $last = [datetime]::Parse((Get-Content $stateFile -Raw).Trim(), [Globalization.CultureInfo]::InvariantCulture)
    if (((Get-Date) - $last).TotalSeconds -lt $CooldownSeconds) { Log "skip restart ($why): last one was at $last"; return }
  }
  Log "restarting midisrv: $why"
  (Get-Date).ToString('o') | Set-Content $stateFile
  $svcPid = (Get-CimInstance Win32_Service -Filter "Name='MidiSrv'").ProcessId
  if ($svcPid) { Stop-Process -Id $svcPid -Force -ErrorAction SilentlyContinue }
  for ($i = 0; $i -lt 40 -and (Get-Service MidiSrv).Status -ne 'Stopped'; $i++) { Start-Sleep -Milliseconds 250 }
  Start-Service MidiSrv -ErrorAction SilentlyContinue
  for ($i = 0; $i -lt 40 -and (Get-Service MidiSrv).Status -ne 'Running'; $i++) { Start-Sleep -Milliseconds 250 }
  Log "midisrv is $((Get-Service MidiSrv).Status)"
}

function Test-Midi {
  # midisrv is demand-started: a stopped service is healthy, the first MIDI client starts it.
  if ((Get-Service MidiSrv).Status -ne 'Running') { return $true }
  $out = [IO.Path]::GetTempFileName()
  $p = Start-Process powershell.exe -ArgumentList '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', "`"$here\probe.ps1`"" `
    -RedirectStandardOutput $out -WindowStyle Hidden -PassThru
  $ok = $p.WaitForExit($ProbeSeconds * 1000)
  if (-not $ok) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
  $text = (Get-Content $out -Raw -ErrorAction SilentlyContinue); Remove-Item $out -ErrorAction SilentlyContinue
  if (-not $ok) { Log "probe hung for ${ProbeSeconds}s (partial: $text)"; return $false }
  # log the port list when it changes (shows the probe works, and when the pedal came and went)
  $portsFile = Join-Path $here 'last-ports.txt'
  $text = "$text".Trim()
  if ($text -ne "$(Get-Content $portsFile -Raw -ErrorAction SilentlyContinue)".Trim()) { Log "ports: $text"; $text | Set-Content $portsFile }
  return $true
}

try {
  $status = (Get-Service MidiSrv -ErrorAction Stop).Status
  if (Test-Path $request) {
    Remove-Item $request -Force -ErrorAction SilentlyContinue
    Restart-Midisrv 'requested by the Virtual Pedal'
  }
  elseif ($status -in 'StopPending', 'StartPending') {
    Start-Sleep 5   # give a normal transition a moment
    if ((Get-Service MidiSrv).Status -in 'StopPending', 'StartPending') { Restart-Midisrv "service stuck in $((Get-Service MidiSrv).Status)" }
  }
  elseif (-not (Test-Midi)) { Restart-Midisrv 'opening a MIDI port hung' }

  Get-PnpDevice -ErrorAction SilentlyContinue |
    Where-Object { -not $_.Present -and ($_.InstanceId -like 'SWD\MIDISRV\MIDIU_APP*STOMPSHIFT*' -or $_.InstanceId -like 'SWD\MMDEVAPI\MIDIU_APP*STOMPSHIFT*') } |
    ForEach-Object { $null = pnputil /remove-device "$($_.InstanceId)"; Log "removed leftover device $($_.InstanceId)" }
}
catch { Log "error: $($_.Exception.Message)" }
