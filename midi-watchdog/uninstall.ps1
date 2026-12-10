# Removes the StompShift MIDI watchdog task and its folder. Asks for administrator permission (UAC).
$ErrorActionPreference = 'Stop'
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`""
  exit $p.ExitCode
}
Unregister-ScheduledTask -TaskName 'StompShift MIDI watchdog' -Confirm:$false -ErrorAction SilentlyContinue
Remove-Item (Join-Path $env:ProgramData 'StompShift\midi-watchdog') -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'StompShift MIDI watchdog removed.'
