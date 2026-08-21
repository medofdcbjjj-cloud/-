$ErrorActionPreference = 'Stop'

$taskName = 'Apple Care Local Server'
$projectPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$serverPath = (Resolve-Path -LiteralPath (Join-Path $projectPath 'server\index.js')).Path
$runnerPath = (Resolve-Path -LiteralPath (Join-Path $projectPath 'scripts\run-autostart-hidden.vbs')).Path
$sessionPath = (Resolve-Path -LiteralPath (Join-Path $projectPath 'server\data\whatsapp-session\session-apple-care')).Path
$siteBrowserPath = Join-Path $env:LOCALAPPDATA 'Apple Care\Browser'
$closeBrowserScript = Join-Path $projectPath 'scripts\close-project-chromium.mjs'

function Get-ProjectProcesses {
  @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    ($_.Name -eq 'node.exe' -and ([string]$_.CommandLine).IndexOf($serverPath, [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
    ($_.Name -eq 'wscript.exe' -and ([string]$_.CommandLine).IndexOf($runnerPath, [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
    ($_.Name -in @('chrome.exe', 'msedge.exe') -and (
      ([string]$_.CommandLine).IndexOf($sessionPath, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
      ([string]$_.CommandLine).IndexOf($siteBrowserPath, [StringComparison]::OrdinalIgnoreCase) -ge 0
    ))
  })
}

function Stop-MatchingProcesses([object[]]$processes) {
  foreach ($process in $processes) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }
}

Write-Host 'Stopping the Apple Care startup task temporarily...' -ForegroundColor Cyan
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
}

Write-Host 'Stopping the project watchdog...' -ForegroundColor Cyan
$watchdogs = @(Get-ProjectProcesses | Where-Object { $_.Name -eq 'wscript.exe' })
Stop-MatchingProcesses $watchdogs

Write-Host 'Closing the WhatsApp Chromium session without logout...' -ForegroundColor Cyan
$node = Get-Command node.exe -ErrorAction SilentlyContinue
if ($node -and (Test-Path -LiteralPath $closeBrowserScript -PathType Leaf)) {
  & $node.Source $closeBrowserScript $sessionPath
}

Write-Host 'Stopping the Apple Care server and bot process...' -ForegroundColor Cyan
$servers = @(Get-ProjectProcesses | Where-Object { $_.Name -eq 'node.exe' })
Stop-MatchingProcesses $servers

$deadline = (Get-Date).AddSeconds(8)
do {
  $remainingBrowsers = @(Get-ProjectProcesses | Where-Object { $_.Name -in @('chrome.exe', 'msedge.exe') })
  if (-not $remainingBrowsers.Count) { break }
  Start-Sleep -Milliseconds 250
} while ((Get-Date) -lt $deadline)

if ($remainingBrowsers.Count) {
  Write-Host 'Closing remaining Chromium child processes belonging to this project...' -ForegroundColor Cyan
  Stop-MatchingProcesses $remainingBrowsers
  Start-Sleep -Milliseconds 500
}

$remaining = @(Get-ProjectProcesses)
if ($remaining.Count) {
  $details = ($remaining | ForEach-Object { "$($_.Name) PID $($_.ProcessId)" }) -join ', '
  throw "Project processes are still running: $details"
}

Write-Host 'Verifying that Cookies files are no longer locked...' -ForegroundColor Cyan
$cookieFiles = @(Get-ChildItem -LiteralPath $sessionPath -Recurse -File -ErrorAction SilentlyContinue | Where-Object {
  $_.Name -like 'Cookies*'
})
foreach ($file in $cookieFiles) {
  $stream = $null
  try {
    $stream = [IO.File]::Open($file.FullName, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
  } finally {
    if ($stream) { $stream.Dispose() }
  }
}

Write-Host ''
Write-Host 'READY FOR TRANSFER' -ForegroundColor Green
Write-Host "Project: $projectPath"
Write-Host "Released Cookies files: $($cookieFiles.Count)"
Write-Host 'Startup task was kept and is stopped temporarily.'
Write-Host 'The project will remain stopped until you start it yourself.'
