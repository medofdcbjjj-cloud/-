param(
  [string]$OutputPath = '',
  [string]$ProjectRoot = ''
)

$ErrorActionPreference = 'Stop'
$projectPath = if ($ProjectRoot) {
  (Resolve-Path -LiteralPath $ProjectRoot).Path
} else {
  (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
}
$envPath = Join-Path $projectPath '.env'
$iconPath = Join-Path $projectPath 'public\img\apple-care.ico'
if (-not (Test-Path -LiteralPath $iconPath -PathType Leaf)) { throw "Shortcut icon is missing: $iconPath" }

$port = 3000
if (Test-Path -LiteralPath $envPath) {
  foreach ($line in Get-Content -LiteralPath $envPath) {
    if ($line -match '^\s*PORT\s*=\s*["'']?(\d+)["'']?\s*$') { $port = [int]$matches[1] }
  }
}
if ($port -lt 1 -or $port -gt 65535) { throw 'PORT in .env is invalid.' }
$loginUrl = "http://127.0.0.1:$port/#/login"
$browserProfile = Join-Path $env:LOCALAPPDATA 'Apple Care\Browser'
$browserCandidates = @(
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe')
) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) }
$browserPath = $browserCandidates | Select-Object -First 1
if (-not $browserPath) { throw 'Google Chrome or Microsoft Edge is required.' }

if (-not $OutputPath) {
  $OutputPath = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Apple Care.lnk'
}
$parent = Split-Path -Parent $OutputPath
if ($parent) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($OutputPath)
$shortcut.TargetPath = $browserPath
$shortcut.Arguments = "--app=`"$loginUrl`" --user-data-dir=`"$browserProfile`" --no-first-run --disable-session-crashed-bubble"
$shortcut.WorkingDirectory = $projectPath
$shortcut.IconLocation = "$iconPath,0"
$shortcut.Description = 'Open the Apple Care login page'
$shortcut.Save()

Write-Host "Shortcut created: $OutputPath" -ForegroundColor Green
Write-Host "URL: $loginUrl" -ForegroundColor Green
