param(
  [string]$PackagePath = '',
  [switch]$ValidateOnly
)

# Safe application updater. User data is explicitly excluded from both package
# input and code replacement: server/data, .env, backups and WhatsApp sessions.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$taskName = 'Apple Care Local Server'
$projectPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$dataPath = Join-Path $projectPath 'server\data'
$maintenanceFlag = Join-Path $dataPath 'maintenance.flag'
$manualStopFlag = Join-Path $dataPath 'manual-stop.flag'
$node = (Get-Command node.exe -ErrorAction Stop).Source
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$serverPath = Join-Path $projectPath 'server\index.js'
$runnerPath = Join-Path $projectPath 'scripts\run-autostart-hidden.vbs'
$workRoot = Join-Path $env:TEMP ("AppleCareUpdate-" + [guid]::NewGuid().ToString('N'))
$extractPath = Join-Path $workRoot 'package'
$rollbackPath = Join-Path $workRoot 'rollback'
$applied = $false

function Step([string]$message) { Write-Host "`n==> $message" -ForegroundColor Cyan }
function Copy-Tree([string]$source, [string]$destination, [string[]]$exclude = @()) {
  if (-not (Test-Path -LiteralPath $source)) { return }
  New-Item -ItemType Directory -Path $destination -Force | Out-Null
  foreach ($item in Get-ChildItem -LiteralPath $source -Force) {
    if ($exclude -contains $item.Name) { continue }
    Copy-Item -LiteralPath $item.FullName -Destination $destination -Recurse -Force
  }
}
function Replace-Tree([string]$source, [string]$destination, [string[]]$preserve = @()) {
  if (-not (Test-Path -LiteralPath $source -PathType Container)) { throw "Update folder missing: $source" }
  New-Item -ItemType Directory -Path $destination -Force | Out-Null
  foreach ($item in Get-ChildItem -LiteralPath $destination -Force) {
    if ($preserve -contains $item.Name) { continue }
    Remove-Item -LiteralPath $item.FullName -Recurse -Force
  }
  foreach ($item in Get-ChildItem -LiteralPath $source -Force) {
    if ($preserve -contains $item.Name) { continue }
    Copy-Item -LiteralPath $item.FullName -Destination $destination -Recurse -Force
  }
}
function Stop-Project {
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  $processes = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    ($_.Name -eq 'node.exe' -and ([string]$_.CommandLine).IndexOf($serverPath, [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
    ($_.Name -eq 'wscript.exe' -and ([string]$_.CommandLine).IndexOf($runnerPath, [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
    ($_.Name -in @('chrome.exe','msedge.exe') -and ([string]$_.CommandLine).IndexOf((Join-Path $dataPath 'whatsapp-session'), [StringComparison]::OrdinalIgnoreCase) -ge 0)
  })
  $processes | Sort-Object @{ Expression = { if ($_.Name -eq 'wscript.exe') { 0 } elseif ($_.Name -eq 'node.exe') { 1 } else { 2 } } } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}
function Start-Project {
  Remove-Item -LiteralPath $manualStopFlag -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $maintenanceFlag -Force -ErrorAction SilentlyContinue
  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if (-not $task) { throw 'Windows startup task is missing. Run INSTALL_AND_START.bat first.' }
  Start-ScheduledTask -TaskName $taskName
}
function Wait-Healthy([int]$port) {
  $deadline = (Get-Date).AddSeconds(120)
  do {
    Start-Sleep -Milliseconds 750
    try {
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 3
      if ($health.status -eq 'ok' -and $health.database -eq 'connected') { return $true }
    } catch {}
  } while ((Get-Date) -lt $deadline)
  return $false
}

try {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $ValidateOnly -and -not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run UPDATE_APP.bat as administrator.'
  }
  if (-not $PackagePath) {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Filter = 'Apple Care update (*.zip)|*.zip'
    $dialog.Title = 'Choose Apple Care update package'
    if ($dialog.ShowDialog() -ne 'OK') { throw 'Update cancelled: no package selected.' }
    $PackagePath = $dialog.FileName
  }
  $PackagePath = (Resolve-Path -LiteralPath $PackagePath).Path
  if ([IO.Path]::GetExtension($PackagePath) -ne '.zip') { throw 'Update package must be a ZIP file.' }

  Step 'Validating update package'
  New-Item -ItemType Directory -Path $extractPath -Force | Out-Null
  Expand-Archive -LiteralPath $PackagePath -DestinationPath $extractPath -Force
  $packageRoot = $extractPath
  if (-not (Test-Path -LiteralPath (Join-Path $packageRoot 'package.json'))) {
    $children = @(Get-ChildItem -LiteralPath $extractPath -Directory)
    if ($children.Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $children[0].FullName 'package.json'))) { $packageRoot = $children[0].FullName }
  }
  foreach ($required in @('package.json','package-lock.json','server\index.js','scripts\install-autostart.ps1')) {
    if (-not (Test-Path -LiteralPath (Join-Path $packageRoot $required) -PathType Leaf)) { throw "Invalid update package: missing $required" }
  }
  foreach ($forbidden in @('.env','server\data','server\data\apple-care.sqlite','server\data\whatsapp-session','server\data\backups')) {
    if (Test-Path -LiteralPath (Join-Path $packageRoot $forbidden)) { throw "Unsafe update package contains protected user data: $forbidden" }
  }
  $currentPackage = Get-Content -LiteralPath (Join-Path $projectPath 'package.json') -Raw | ConvertFrom-Json
  $nextPackage = Get-Content -LiteralPath (Join-Path $packageRoot 'package.json') -Raw | ConvertFrom-Json
  $currentVersion = [version]$currentPackage.version
  $nextVersion = [version]$nextPackage.version
  if ($nextVersion -le $currentVersion) { throw "Update version $nextVersion must be newer than installed version $currentVersion." }
  Write-Host "Validated version $currentVersion -> $nextVersion" -ForegroundColor Green
  if ($ValidateOnly) { exit 0 }

  Step 'Building update in an isolated staging folder'
  Push-Location $packageRoot
  try {
    $env:PUPPETEER_SKIP_DOWNLOAD = 'true'
    & $npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Staged npm ci failed.' }
    & $npm run build
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $packageRoot 'dist\index.html'))) { throw 'Staged frontend build failed.' }
  } finally { Pop-Location }

  Step 'Creating safe database backup and code rollback snapshot'
  Push-Location $projectPath
  try {
    & $node --input-type=module -e "import { runDatabaseBackup } from './server/services/database-backup.service.js'; import { closeDatabase } from './server/db/connection.js'; await runDatabaseBackup('pre-update'); closeDatabase();"
    if ($LASTEXITCODE -ne 0) { throw 'Pre-update database backup failed.' }
  } finally { Pop-Location }
  New-Item -ItemType Directory -Path $rollbackPath -Force | Out-Null
  foreach ($name in @('src','public','scripts','dist')) { Copy-Tree (Join-Path $projectPath $name) (Join-Path $rollbackPath $name) }
  Copy-Tree (Join-Path $projectPath 'server') (Join-Path $rollbackPath 'server') @('data')
  foreach ($name in @('package.json','package-lock.json','index.html','vite.config.js','INSTALL_AND_START.bat','RESTART_SERVER.bat','STOP_SERVER.bat','STOP_FOR_TRANSFER.bat','UPDATE_APP.bat','RECREATE_SHORTCUT.bat')) {
    if (Test-Path -LiteralPath (Join-Path $projectPath $name)) { Copy-Item -LiteralPath (Join-Path $projectPath $name) -Destination (Join-Path $rollbackPath $name) -Force }
  }

  [IO.File]::WriteAllText($maintenanceFlag, "Update started $(Get-Date -Format o)")
  Stop-Project

  Step 'Applying validated application files'
  foreach ($name in @('src','public','scripts','dist')) { Replace-Tree (Join-Path $packageRoot $name) (Join-Path $projectPath $name) }
  Replace-Tree (Join-Path $packageRoot 'server') (Join-Path $projectPath 'server') @('data')
  foreach ($name in @('package.json','package-lock.json','index.html','vite.config.js','INSTALL_AND_START.bat','RESTART_SERVER.bat','STOP_SERVER.bat','STOP_FOR_TRANSFER.bat','UPDATE_APP.bat','RECREATE_SHORTCUT.bat')) {
    $source = Join-Path $packageRoot $name
    if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination (Join-Path $projectPath $name) -Force }
  }
  $applied = $true

  Step 'Installing dependencies and applying safe migrations'
  Push-Location $projectPath
  try {
    $env:PUPPETEER_SKIP_DOWNLOAD = 'true'
    & $npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Production npm ci failed.' }
    & $npm run db:migrate
    if ($LASTEXITCODE -ne 0) { throw 'Database migration failed. Database rollback is not claimed.' }
  } finally { Pop-Location }

  $port = if ($env:PORT) { [int]$env:PORT } else { 3000 }
  Start-Project
  if (-not (Wait-Healthy $port)) { throw 'Post-update health check failed.' }
  Write-Host ('UPDATE COMPLETED SUCCESSFULLY - version ' + $nextVersion) -ForegroundColor Green
  exit 0
} catch {
  Write-Host ('UPDATE FAILED: ' + $_.Exception.Message) -ForegroundColor Red
  if ($applied -and (Test-Path -LiteralPath $rollbackPath)) {
    Write-Host 'Restoring previous application code...' -ForegroundColor Yellow
    try {
      Stop-Project
      foreach ($name in @('src','public','scripts','dist')) { Replace-Tree (Join-Path $rollbackPath $name) (Join-Path $projectPath $name) }
      Replace-Tree (Join-Path $rollbackPath 'server') (Join-Path $projectPath 'server') @('data')
      foreach ($item in Get-ChildItem -LiteralPath $rollbackPath -File) { Copy-Item -LiteralPath $item.FullName -Destination (Join-Path $projectPath $item.Name) -Force }
      Push-Location $projectPath
      try { & $npm ci --no-audit --no-fund; & $npm run build } finally { Pop-Location }
      Start-Project
      Write-Host 'Previous code restored. Database migrations, if any ran, were not reversed.' -ForegroundColor Yellow
    } catch {
      Write-Host ('ROLLBACK FAILED: ' + $_.Exception.Message + '. Run INSTALL_AND_START.bat after manual inspection.') -ForegroundColor Red
    }
  } else {
    Remove-Item -LiteralPath $maintenanceFlag -Force -ErrorAction SilentlyContinue
  }
  exit 1
} finally {
  if (Test-Path -LiteralPath $workRoot) { Remove-Item -LiteralPath $workRoot -Recurse -Force -ErrorAction SilentlyContinue }
}
