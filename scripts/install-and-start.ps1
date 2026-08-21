$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$taskName = 'Apple Care Local Server'
$projectPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$serverPath = Join-Path $projectPath 'server\index.js'
$dataPath = Join-Path $projectPath 'server\data'
$defaultDatabasePath = Join-Path $dataPath 'apple-care.sqlite'
$envPath = Join-Path $projectPath '.env'
$lockPath = Join-Path $projectPath 'package-lock.json'
$packagePath = Join-Path $projectPath 'package.json'
$statePath = Join-Path $dataPath 'setup-state.json'
$backupPath = Join-Path $dataPath 'backups\apple-care.sqlite'
$sessionPath = Join-Path $dataPath 'whatsapp-session\session-apple-care'
$shortcutIconPath = Join-Path $projectPath 'public\img\apple-care.ico'
$siteBrowserProfilePath = Join-Path $env:LOCALAPPDATA 'Apple Care\Browser'
$minimumNodeVersion    = [version]'22.5.0'
$manualStopFlagPath    = Join-Path $dataPath 'manual-stop.flag'
$restartLockPath       = Join-Path $projectPath 'restart.lock'

function Write-Step([string]$message) {
  Write-Host "`n==> $message" -ForegroundColor Cyan
}

function Fail([string]$message) {
  throw $message
}

function Refresh-ProcessPath {
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = (@($machinePath, $userPath) | Where-Object { $_ }) -join ';'
}

function Find-NodeTools {
  Refresh-ProcessPath
  return [pscustomobject]@{
    Node = Get-Command node.exe -ErrorAction SilentlyContinue
    Npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
  }
}

function Node-MeetsMinimum($tools) {
  if (-not $tools.Node -or -not $tools.Npm) { return $false }
  try {
    return [version]((& $tools.Node.Source -p 'process.versions.node').Trim()) -ge $minimumNodeVersion
  } catch {
    return $false
  }
}

function Install-NodeFromOfficialMsi {
  Write-Host 'winget is unavailable or did not complete. Using the official nodejs.org MSI.' -ForegroundColor Yellow
  $architecture = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
  if ($architecture -notin @('x64', 'arm64')) {
    Fail "Automatic Node.js installation is not supported for Windows architecture: $architecture"
  }

  $releases = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 60
  $fileToken = "win-$architecture-msi"
  $release = $releases | Where-Object {
    $_.lts -and $_.files -contains $fileToken `
      -and [version]($_.version.TrimStart('v')) -ge $minimumNodeVersion
  } | Select-Object -First 1
  if (-not $release) { Fail 'Could not find a compatible official Node.js LTS MSI.' }

  $version = [string]$release.version
  $fileName = "node-$version-$architecture.msi"
  $downloadBase = "https://nodejs.org/dist/$version"
  $installerDirectory = Join-Path $dataPath 'temp\node-installer'
  New-Item -ItemType Directory -Path $installerDirectory -Force | Out-Null
  $installerPath = Join-Path $installerDirectory $fileName
  $checksumsPath = Join-Path $installerDirectory 'SHASUMS256.txt'

  try {
    Write-Host "Downloading official Node.js LTS $version..." -ForegroundColor Cyan
    Invoke-WebRequest -UseBasicParsing -Uri "$downloadBase/$fileName" -OutFile $installerPath -TimeoutSec 600
    Invoke-WebRequest -UseBasicParsing -Uri "$downloadBase/SHASUMS256.txt" -OutFile $checksumsPath -TimeoutSec 60
    $checksumText = Get-Content -LiteralPath $checksumsPath -Raw
    $escapedName = [regex]::Escape($fileName)
    $checksumMatch = [regex]::Match($checksumText, "(?im)^([a-f0-9]{64})\s+\*?$escapedName\s*$")
    if (-not $checksumMatch.Success) { Fail 'The official Node.js checksum entry was not found.' }
    $actualHash = (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256).Hash
    if ($actualHash -ne $checksumMatch.Groups[1].Value.ToUpperInvariant()) {
      Fail 'Node.js installer SHA-256 validation failed. Installation was cancelled.'
    }

    $installation = Start-Process -FilePath 'msiexec.exe' `
      -ArgumentList @('/i', "`"$installerPath`"", '/qn', '/norestart') `
      -Wait -PassThru
    if ($installation.ExitCode -notin @(0, 3010)) {
      Fail "The official Node.js installer failed with exit code $($installation.ExitCode)."
    }
  } finally {
    Remove-Item -LiteralPath $installerPath -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $checksumsPath -Force -ErrorAction SilentlyContinue
  }
}

function Install-NodeLts {
  Write-Step 'Installing the official Node.js LTS automatically'
  $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
  if ($winget) {
    & $winget.Source install --id OpenJS.NodeJS.LTS --exact --source winget --silent `
      --accept-package-agreements --accept-source-agreements --disable-interactivity
    Refresh-ProcessPath
    if (Node-MeetsMinimum (Find-NodeTools)) { return }
    Write-Host 'winget did not make a compatible Node.js version available; trying the official MSI.' -ForegroundColor Yellow
  }

  Install-NodeFromOfficialMsi
  Refresh-ProcessPath
  if (-not (Node-MeetsMinimum (Find-NodeTools))) {
    Fail 'Node.js installation finished, but node.exe and npm.cmd are not available in PATH.'
  }
}

function Read-DotEnv([string]$path) {
  $values = @{}
  if (-not (Test-Path -LiteralPath $path)) { return $values }
  foreach ($line in Get-Content -LiteralPath $path) {
    if ($line -notmatch '^\s*([^#\s][^=]*)=(.*)$') { continue }
    $name = $matches[1].Trim()
    $value = $matches[2].Trim()
    if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    $values[$name] = $value
  }
  return $values
}

function Stop-ExistingProjectInstance([string[]]$knownServerPaths) {
  $existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  $knownRunnerPaths = @((Join-Path $projectPath 'scripts\run-autostart-hidden.vbs'))
  if ($existingTask) {
    foreach ($action in $existingTask.Actions) {
      foreach ($match in [regex]::Matches([string]$action.Arguments, '"([^\"]*server\\index\.js)"')) {
        $knownServerPaths += $match.Groups[1].Value
      }
      foreach ($match in [regex]::Matches([string]$action.Arguments, '"([^\"]*run-autostart-hidden\.vbs)"')) {
        $knownRunnerPaths += $match.Groups[1].Value
      }
    }
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
  }

  $knownServerPaths = @($knownServerPaths | Where-Object { $_ } | Select-Object -Unique)
  $knownRunnerPaths = @($knownRunnerPaths | Where-Object { $_ } | Select-Object -Unique)
  $processes = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  foreach ($process in $processes) {
    $command = [string]$process.CommandLine
    if (-not $command) { continue }
    $isServer = $process.Name -eq 'node.exe' -and @($knownServerPaths | Where-Object {
      $command.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0
    }).Count -gt 0
    $isRunner = $process.Name -eq 'wscript.exe' -and @($knownRunnerPaths | Where-Object {
      $command.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0
    }).Count -gt 0
    if ($isServer -or $isRunner) {
      Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }

  $sessionMarker = Join-Path $dataPath 'whatsapp-session\session-apple-care'
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -eq 'chrome.exe' -and ([string]$_.CommandLine).IndexOf(
      $sessionMarker,
      [StringComparison]::OrdinalIgnoreCase
    ) -ge 0
  } | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  }
}

try {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Fail 'Administrator permission is required. Right-click INSTALL_AND_START.bat and choose Run as administrator.'
  }

  Set-Location -LiteralPath $projectPath
  Write-Step "Checking project at: $projectPath"
  foreach ($required in @($packagePath, $lockPath, $serverPath, $defaultDatabasePath)) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
      Fail "Required project file is missing: $required"
    }
  }
  if ((Get-Item -LiteralPath $defaultDatabasePath).Length -le 0) {
    Fail 'The existing database file is empty. Setup stopped without creating a replacement.'
  }

  # ── Pre-flight checks ────────────────────────────────────────────────────────
  Write-Step 'Running pre-flight checks'

  # Disk space (require at least 512 MB free on the project drive)
  $driveLetter = (Split-Path -Qualifier $projectPath).TrimEnd(':')
  $psDrive = Get-PSDrive -Name $driveLetter -ErrorAction SilentlyContinue
  if ($psDrive -and $psDrive.Free -lt 512MB) {
    Fail "Less than 512 MB of free disk space available ($([math]::Round($psDrive.Free / 1MB)) MB). Free up space and try again."
  }
  $freeBytes = if ($psDrive) { $psDrive.Free } else { 0 }
  $freeMb = [math]::Round($freeBytes / 1MB)
  Write-Host "  Disk space: $freeMb MB free. OK." -ForegroundColor Green

  # Write permission on the data folder
  New-Item -ItemType Directory -Path $dataPath -Force | Out-Null
  $testWritePath = Join-Path $dataPath '.write-test-tmp'
  try {
    [IO.File]::WriteAllText($testWritePath, 'x')
    Remove-Item -LiteralPath $testWritePath -Force -ErrorAction SilentlyContinue
    Write-Host '  Write permissions: OK.' -ForegroundColor Green
  } catch {
    Fail "Cannot write to the project data folder. Check permissions: $dataPath"
  }

  $nodeWasInstalled = $false
  $nodeTools = Find-NodeTools
  if (-not (Node-MeetsMinimum $nodeTools)) {
    Install-NodeLts
    $nodeWasInstalled = $true
    $nodeTools = Find-NodeTools
  }
  $nodeCommand = $nodeTools.Node
  $npmCommand = $nodeTools.Npm
  if (-not $nodeCommand -or -not $npmCommand) { Fail 'Node.js or npm is unavailable after installation.' }
  $nodePath = $nodeCommand.Source
  $npmPath = $npmCommand.Source
  $nodeVersionText = (& $nodePath -p 'process.versions.node').Trim()
  $nodeVersion = [version]$nodeVersionText
  if ($nodeVersion -lt $minimumNodeVersion) {
    Fail "Node.js $nodeVersionText is too old after automatic installation. Version 22.5 or newer is required."
  }
  Write-Host "Node.js $nodeVersionText and npm are available." -ForegroundColor Green

  $envValues = Read-DotEnv $envPath
  $databasePath = $defaultDatabasePath
  if ($envValues.ContainsKey('DATABASE_PATH') -and $envValues.DATABASE_PATH) {
    if ([IO.Path]::IsPathRooted($envValues.DATABASE_PATH)) {
      Fail 'DATABASE_PATH in .env is absolute and depends on another computer. Use a relative path before transfer.'
    }
    $databasePath = [IO.Path]::GetFullPath((Join-Path $projectPath $envValues.DATABASE_PATH))
    if (-not (Test-Path -LiteralPath $databasePath -PathType Leaf)) {
      Fail "The configured existing database was not found: $databasePath"
    }
  }
  $env:DATABASE_PATH = $databasePath
  $port = 3000
  if ($envValues.ContainsKey('PORT') -and $envValues.PORT) {
    $parsedPort = 0
    if (-not [int]::TryParse($envValues.PORT, [ref]$parsedPort) -or $parsedPort -lt 1 -or $parsedPort -gt 65535) {
      Fail 'PORT in .env is invalid.'
    }
    $port = $parsedPort
  }
  $localUrl = "http://127.0.0.1:$port"
  $loginUrl  = "$localUrl/#/login"

  # Port occupancy check — must distinguish this project from an unrelated program
  $portListener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($portListener) {
    $ownerPid  = $portListener.OwningProcess
    $ownerProc = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerPid" -ErrorAction SilentlyContinue
    $isOurServer = $ownerProc -and $ownerProc.Name -eq 'node.exe' -and
      ([string]$ownerProc.CommandLine).IndexOf($serverPath, [StringComparison]::OrdinalIgnoreCase) -ge 0
    if ($isOurServer) {
      Write-Host "  Port ${port}: used by this project -- will be stopped in the next step." -ForegroundColor Yellow
    } else {
      $ownerName = if ($ownerProc) { $ownerProc.Name } else { 'unknown' }
      Fail "Port ${port} is already in use by another program: $ownerName (PID $ownerPid). Stop that program first, or set a different PORT in .env."
    }
  } else {
    Write-Host "  Port ${port}: free. OK." -ForegroundColor Green
  }

  Write-Step 'Preparing project folders'
  foreach ($directory in @(
    (Join-Path $dataPath 'backups'),
    (Join-Path $dataPath 'logs'),
    (Join-Path $dataPath 'temp')
  )) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
  }
  if (-not (Test-Path -LiteralPath (Join-Path $projectPath '.env.example'))) {
    Fail '.env.example is missing.'
  }
  $envStatusMsg = if (Test-Path -LiteralPath $envPath) { '.env found.' } else { '.env is optional; safe local defaults will be used.' }
  Write-Host $envStatusMsg -ForegroundColor Green

  Write-Step 'Stopping only an existing Apple Care instance'
  Stop-ExistingProjectInstance @($serverPath)

  # Clear manual-stop flag (INSTALL_AND_START always means "start it").
  if (Test-Path -LiteralPath $manualStopFlagPath) {
    Remove-Item -LiteralPath $manualStopFlagPath -Force -ErrorAction SilentlyContinue
    Write-Host '  Manual stop flag cleared.' -ForegroundColor Green
  }
  # Clear stale restart lock if present.
  if (Test-Path -LiteralPath $restartLockPath) {
    Remove-Item -LiteralPath $restartLockPath -Force -ErrorAction SilentlyContinue
  }

  Write-Step 'Checking dependencies'
  $lockHash = (Get-FileHash -LiteralPath $lockPath -Algorithm SHA256).Hash
  $dependenciesReady = $false
  if (Test-Path -LiteralPath $statePath) {
    try {
      $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
      $dependenciesReady = $state.computerName -eq $env:COMPUTERNAME `
        -and $state.nodeVersion -eq $nodeVersionText `
        -and $state.packageLockHash -eq $lockHash `
        -and (Test-Path -LiteralPath (Join-Path $projectPath 'node_modules\express\package.json')) `
        -and (Test-Path -LiteralPath (Join-Path $projectPath 'node_modules\vite\package.json')) `
        -and (Test-Path -LiteralPath (Join-Path $projectPath 'node_modules\rolldown'))
    } catch {
      $dependenciesReady = $false
    }
  }
  if ($dependenciesReady) {
    Write-Host 'Dependencies already match this computer; npm ci skipped.' -ForegroundColor Green
  } else {
    $chromeCandidates = @(
      (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
      (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
      (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
    $previousPuppeteerSkip = $env:PUPPETEER_SKIP_DOWNLOAD
    try {
      if ($chromeCandidates.Count -gt 0) {
        $env:PUPPETEER_SKIP_DOWNLOAD = 'true'
        Write-Host 'System Chrome found; unnecessary Puppeteer browser download skipped.' -ForegroundColor Green
      }
      # Internet connectivity check before downloading packages
      Write-Host '  Checking internet connectivity for npm ci...' -ForegroundColor Cyan
      $internetOk = $false
      try {
        $null = Invoke-WebRequest -UseBasicParsing -Uri 'https://registry.npmjs.org/' -TimeoutSec 12
        $internetOk = $true
      } catch {
        $err = $_.Exception.Message
      }
      if (-not $internetOk) {
        Fail "No internet connection detected. Error: $err"
      }
      Write-Host '  Internet: OK.' -ForegroundColor Green

      & $npmPath ci --no-audit --no-fund
      if ($LASTEXITCODE -ne 0) { Fail 'npm ci failed. Check the error output above and ensure a working internet connection.' }

      # Verify the Vite 8 bundler (Rolldown) was installed correctly.
      # Rolldown replaces Rollup in Vite 8.x; missing it causes the exact
      # "Cannot find module @rollup/rollup-win32-x64-msvc" error seen on transfer.
      $rolldownPath = Join-Path $projectPath 'node_modules\rolldown'
      $vitePath     = Join-Path $projectPath 'node_modules\vite'
      if (-not (Test-Path -LiteralPath $vitePath)) {
        Fail 'Vite is missing from node_modules after npm ci. Check npm output above.'
      }
      if (-not (Test-Path -LiteralPath $rolldownPath)) {
        Fail 'Rolldown (Vite 8 bundler) is missing from node_modules after npm ci. The frontend build would fail. Ensure npm ci ran without network errors.'
      }
      Write-Host '  Frontend bundler (Rolldown / Vite 8): OK.' -ForegroundColor Green
    } finally {
      if ($null -eq $previousPuppeteerSkip) {
        Remove-Item Env:PUPPETEER_SKIP_DOWNLOAD -ErrorAction SilentlyContinue
      } else {
        $env:PUPPETEER_SKIP_DOWNLOAD = $previousPuppeteerSkip
      }
    }
    [pscustomobject]@{
      computerName = $env:COMPUTERNAME
      nodeVersion = $nodeVersionText
      packageLockHash = $lockHash
      installedAt = [DateTime]::UtcNow.ToString('o')
    } | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8
  }

  Write-Step 'Building the frontend'
  & $npmPath run build
  if ($LASTEXITCODE -ne 0) { Fail 'Frontend build failed.' }

  Write-Step 'Validating the existing database'
  $databaseCheckCode = @'
import { database, closeDatabase } from './server/db/connection.js';
const integrity = String(Object.values(database.prepare('PRAGMA integrity_check').get())[0]).toLowerCase();
const foreignKeys = database.prepare('PRAGMA foreign_key_check').all();
const productCount = database.prepare('SELECT COUNT(*) AS count FROM products').get().count;
closeDatabase();
if (integrity !== 'ok' || foreignKeys.length) process.exit(3);
console.log(JSON.stringify({ integrity, productCount }));
'@
  $databaseCheck = & $nodePath --input-type=module -e $databaseCheckCode
  if ($LASTEXITCODE -ne 0) { Fail 'Database integrity validation failed. The server was not started.' }
  Write-Host "Database is healthy: $databaseCheck" -ForegroundColor Green

  Write-Step 'Creating a safe current database backup'
  $backupCode = @'
import { runDatabaseBackup, databaseBackupPath } from './server/services/database-backup.service.js';
import { closeDatabase } from './server/db/connection.js';
await runDatabaseBackup('portable setup');
console.log(databaseBackupPath);
closeDatabase();
'@
  & $nodePath --input-type=module -e $backupCode
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $backupPath -PathType Leaf)) {
    Fail 'The safe database backup could not be created. The server was not started.'
  }
  $backupFiles = @(Get-ChildItem -LiteralPath (Split-Path $backupPath) -File)
  if ($backupFiles.Count -ne 1 -or $backupFiles[0].Name -ne 'apple-care.sqlite') {
    Fail 'The backup directory does not contain exactly one validated backup file.'
  }

  Write-Step 'Installing the single hidden Windows startup task'
  $serviceStartUtc = [DateTime]::UtcNow
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'install-autostart.ps1') -SkipBuild
  if ($LASTEXITCODE -ne 0) { Fail 'Windows startup task installation failed.' }

  Write-Step 'Waiting for the local server'
  $serverReady = $false
  $deadline = (Get-Date).AddSeconds(120)
  do {
    Start-Sleep -Milliseconds 750
    try {
      $health = Invoke-RestMethod -Uri "$localUrl/api/health" -TimeoutSec 3
      if ($health.status -eq 'ok' -and $health.database -eq 'connected') {
        $serverReady = $true
        break
      }
    } catch {}
  } while ((Get-Date) -lt $deadline)
  if (-not $serverReady) { Fail "The server did not become ready at $localUrl within 120 seconds." }

  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
  $matchingTasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -eq $taskName })
  if ($matchingTasks.Count -ne 1 -or -not $task.Settings.Hidden -or $task.Settings.MultipleInstances -ne 'IgnoreNew') {
    Fail 'Startup task verification failed.'
  }
  $serverInstances = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -eq 'node.exe' -and ([string]$_.CommandLine).IndexOf(
      $serverPath,
      [StringComparison]::OrdinalIgnoreCase
    ) -ge 0
  })
  if ($serverInstances.Count -ne 1) { Fail "Expected one server instance, found $($serverInstances.Count)." }

  Write-Step 'Creating the Desktop shortcut'
  $shortcutPath = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Apple Care.lnk'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'recreate-shortcut.ps1') -OutputPath $shortcutPath -ProjectRoot $projectPath
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $shortcutPath -PathType Leaf)) {
    Fail 'Desktop shortcut creation failed.'
  }

  Write-Step 'Tidying commercial project files'
  foreach ($internalPath in @(
    (Join-Path $projectPath 'scripts'),
    (Join-Path $projectPath 'server'),
    (Join-Path $projectPath 'src'),
    (Join-Path $projectPath 'public'),
    (Join-Path $projectPath 'dist'),
    (Join-Path $projectPath 'node_modules'),
    (Join-Path $projectPath 'temp'),
    (Join-Path $projectPath 'package.json'),
    (Join-Path $projectPath 'package-lock.json'),
    (Join-Path $projectPath 'pnpm-lock.yaml'),
    (Join-Path $projectPath 'pnpm-workspace.yaml'),
    (Join-Path $projectPath 'vite.config.js'),
    (Join-Path $projectPath 'index.html'),
    (Join-Path $projectPath '.env.example')
  )) {
    if (Test-Path -LiteralPath $internalPath) { & attrib.exe +h $internalPath }
  }
  Write-Host 'Internal files were hidden for a cleaner folder view (data and functionality are unchanged).' -ForegroundColor Green

  $whatsappStatusCode = @'
import { database, closeDatabase } from './server/db/connection.js';
const row = database.prepare('SELECT status, phone FROM whatsapp_connections WHERE id = 1').get() || {};
console.log(JSON.stringify(row));
closeDatabase();
'@
  $persistedWhatsapp = (& $nodePath --input-type=module -e $whatsappStatusCode | ConvertFrom-Json)
  $provider = if ($envValues.ContainsKey('WHATSAPP_PROVIDER')) { $envValues.WHATSAPP_PROVIDER } else { 'webjs' }
  $whatsappStatus = 'QR REQUIRED - open the website shortcut and link WhatsApp once'
  $phoneSuffix = if ($persistedWhatsapp.phone) { " - $($persistedWhatsapp.phone)" } else { '' }
  if ($provider -eq 'cloud') {
    $whatsappStatus = 'CLOUD PROVIDER CONFIGURED BY .env'
  } elseif ($persistedWhatsapp.status -eq 'linked' -and (Test-Path -LiteralPath $sessionPath)) {
    $whatsappStatus = "SAVED SESSION FOUND$phoneSuffix"
    $whatsappDeadline = (Get-Date).AddSeconds(180)
    do {
      Start-Sleep -Seconds 2
      $connectedAfterStart = $false
      $logPath = Join-Path $dataPath 'logs\app.log'
      if (Test-Path -LiteralPath $logPath) {
        foreach ($line in Get-Content -LiteralPath $logPath -Tail 250) {
          if ($line -notmatch 'WhatsApp connected successfully') { continue }
          $timestamp = [DateTime]::MinValue
          if ($line.Length -ge 24 -and [DateTime]::TryParse($line.Substring(0, 24), [ref]$timestamp)) {
            if ($timestamp.ToUniversalTime() -ge $serviceStartUtc.AddSeconds(-2)) {
              $connectedAfterStart = $true
              break
            }
          }
        }
      }
      if ($connectedAfterStart) {
        $whatsappStatus = "LINKED$phoneSuffix"
        break
      }
    } while ((Get-Date) -lt $whatsappDeadline)
    if (-not $connectedAfterStart) {
      $whatsappStatus = "FAIL (Saved session found but could not connect. Re-link required.)"
    }
  }

  Write-Host "`n============================================================" -ForegroundColor Green
  Write-Host 'SETUP COMPLETED SUCCESSFULLY' -ForegroundColor Green
  Write-Host '============================================================' -ForegroundColor Green
  $nodeSuffix = if ($nodeWasInstalled) { ' - INSTALLED AUTOMATICALLY' } else { ' - ALREADY AVAILABLE' }
  Write-Host "Local website : $localUrl"
  Write-Host "Node.js       : $nodeVersionText$nodeSuffix"
  Write-Host 'Server        : READY'
  Write-Host 'Database      : HEALTHY - existing data preserved'
  Write-Host "WhatsApp      : $whatsappStatus"
  Write-Host 'Startup       : ENABLED - HIDDEN - ONE TASK / ONE SERVER'
  Write-Host "Backup        : READY - daily at 02:00 - $backupPath"
  Write-Host "Desktop link  : $shortcutPath"
  Write-Host '============================================================' -ForegroundColor Green
  exit 0
} catch {
  Write-Host "`nSETUP ERROR: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'The existing database was not deleted or replaced.' -ForegroundColor Yellow
  exit 1
}
