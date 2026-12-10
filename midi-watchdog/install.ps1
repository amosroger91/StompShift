# Installs the StompShift MIDI watchdog: copies watchdog.ps1 and probe.ps1 to %ProgramData%\StompShift\midi-watchdog
# and registers the scheduled task "StompShift MIDI watchdog" (runs as SYSTEM at startup and every minute).
# Asks for administrator permission once (UAC); after that the watchdog never prompts.
#   powershell -ExecutionPolicy Bypass -File midi-watchdog\install.ps1
# Remove with uninstall.ps1.
$ErrorActionPreference = 'Stop'
$TaskName = 'StompShift MIDI watchdog'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`""
  exit $p.ExitCode
}

$dest = Join-Path $env:ProgramData 'StompShift\midi-watchdog'
New-Item -ItemType Directory -Force $dest, (Join-Path $dest 'requests') | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'watchdog.ps1'), (Join-Path $PSScriptRoot 'probe.ps1') $dest -Force

# The scripts run as SYSTEM, so only administrators may change them. Users may only drop a restart request
# (the Virtual Pedal does, when it sees the MIDI service hang) and read the log.
$null = icacls $dest /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX'
$null = icacls (Join-Path $dest 'requests') /grant '*S-1-5-32-545:(OI)(CI)M'

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dest\watchdog.ps1`""
$every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$boot = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2) `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -Hidden
$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $every, $boot -Settings $settings -Principal $principal `
  -Description 'Restarts the Windows MIDI service when it hangs (microsoft/MIDI#1047) and removes leftover StompShift virtual MIDI devices. From StompShift (github.com/amosroger91/StompShift).' -Force | Out-Null

# Let signed-in users start the task on demand (schtasks /run), so the Virtual Pedal can trigger a check at once.
$svc = New-Object -ComObject Schedule.Service; $svc.Connect()
$task = $svc.GetFolder('\').GetTask($TaskName)
$sd = $task.GetSecurityDescriptor(4)   # DACL only
if ($sd -notmatch '\(A;;GRGX;;;AU\)') { $task.SetSecurityDescriptor($sd + '(A;;GRGX;;;AU)', 0) }

Start-ScheduledTask -TaskName $TaskName
Write-Host "Installed '$TaskName' -> $dest (log: $dest\watchdog.log)"
