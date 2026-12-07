# Build StompShift-Virtual-Pedal.exe (single file, self-contained).
#   powershell -File virtual-pedal/build.ps1 [-Arch x64|arm64] [-Dotnet path\to\dotnet.exe]
# Needs the .NET 10 SDK. Fetches Microsoft's Windows.Devices.Midi2 NuGet package (not on nuget.org) from the
# github.com/microsoft/MIDI release and checks it against the SHA-256 GitHub publishes for it.
param([string]$Arch = 'x64', [string]$Dotnet = 'dotnet')
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$feed = Join-Path $repo '.build\nuget'
$pkg = 'Windows.Devices.Midi2.0.99.107-preview.15.nupkg'
$url = "https://github.com/microsoft/MIDI/releases/download/inbox-preview-15/$pkg"
$sha = '267a321f3d07ab4c6702684c674cf001f4198a91cc73d5d061dd03f160ff5c3f'

New-Item -ItemType Directory -Force $feed | Out-Null
$file = Join-Path $feed $pkg
if (-not (Test-Path $file) -or (Get-FileHash $file -Algorithm SHA256).Hash.ToLower() -ne $sha) {
  Write-Host "Downloading $pkg"
  Invoke-WebRequest $url -OutFile $file -UseBasicParsing
  $got = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
  if ($got -ne $sha) { Remove-Item $file; throw "SHA-256 mismatch for $pkg (got $got)" }
}

# cswinrt build tools are framework-dependent: point them at the SDK in use.
if ($Dotnet -ne 'dotnet') { $env:DOTNET_ROOT = Split-Path -Parent (Resolve-Path $Dotnet) }
$out = Join-Path $repo ".build\virtual-pedal\$Arch"
& $Dotnet publish (Join-Path $PSScriptRoot 'app\StompShift.VirtualPedal.csproj') -c Release -r "win-$Arch" -p:Platform=$Arch -o $out
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed ($LASTEXITCODE)" }
Get-ChildItem $out -Filter *.exe | ForEach-Object { Write-Host ("built {0} ({1:N1} MB)" -f $_.FullName, ($_.Length / 1MB)) }
