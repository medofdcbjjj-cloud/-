#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# ── Paths ────────────────────────────────────────────────────────────────────
$taskName        = 'Apple Care Local Server'
$projectPath     = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$serverPath      = Join-Path $projectPath 'server\index.js'
$runnerPath      = Join-Path $projectPath 'scripts\run-autostart-hidden.vbs'
$dataPath        = Join-Path $projectPath 'server\data'
$manualStopFlag  = Join-Path $dataPath 'manual-stop.flag'
$restartLockPath = Join-Path $projectPath 'restart.lock'
$sessionPath     = Join-Path $dataPath 'whatsapp-session\session-apple-care'
$siteBrowserPath = Join-Path $env:LOCALAPPDATA 'Apple Care\Browser'
$envPath         = Join-Path $projectPath '.env'
$wscriptPath     = Join-Path $env:SystemRoot 'System32\wscript.exe'

function Read-DotEnv([string]$path) {
    $values = @{}
    if (-not (Test-Path -LiteralPath $path)) { return $values }
    foreach ($line in Get-Content -LiteralPath $path) {
        if ($line -notmatch '^\s*([^#\s][^=]*)=(.*)$') { continue }
        $name  = $matches[1].Trim()
        $value = $matches[2].Trim()
        if (($value.StartsWith('"') -and $value.EndsWith('"')) -or
            ($value.StartsWith("'") -and $value.EndsWith("'"))) {
            $value = $value.Substring(1, $value.Length - 2)
        }
        $values[$name] = $value
    }
    return $values
}

function Get-AppleCareProcesses {
    @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        ($_.Name -eq 'node.exe'    -and ([string]$_.CommandLine).IndexOf($serverPath,   [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
        ($_.Name -eq 'wscript.exe' -and ([string]$_.CommandLine).IndexOf($runnerPath,   [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
        ($_.Name -in @('chrome.exe','msedge.exe') -and (
            ([string]$_.CommandLine).IndexOf($sessionPath,     [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
            ([string]$_.CommandLine).IndexOf($siteBrowserPath, [StringComparison]::OrdinalIgnoreCase) -ge 0
        ))
    })
}

# ── Concurrent-restart lock ───────────────────────────────────────────────────
# Prevents two simultaneous RESTART_SERVER.bat invocations from producing
# two server instances.
$lockAcquired = $false
try {
    Set-Location -LiteralPath $projectPath

    if (Test-Path -LiteralPath $restartLockPath) {
        $lockAge = ((Get-Date) - (Get-Item -LiteralPath $restartLockPath).LastWriteTime).TotalSeconds
        if ($lockAge -lt 120) {
            throw 'A restart is already in progress. Wait a moment, then try again.'
        }
        Remove-Item -LiteralPath $restartLockPath -Force -ErrorAction SilentlyContinue
    }
    [IO.File]::WriteAllText($restartLockPath, "Restart started at $(Get-Date -Format 'o')`n")
    $lockAcquired = $true

    # ── Read port from .env ───────────────────────────────────────────────────
    $envValues = Read-DotEnv $envPath
    $port = 3000
    if ($envValues.ContainsKey('PORT') -and $envValues.PORT) {
        $parsed = 0
        if ([int]::TryParse($envValues.PORT, [ref]$parsed) -and $parsed -ge 1 -and $parsed -le 65535) {
            $port = $parsed
        }
    }
    $localUrl = "http://127.0.0.1:$port"

    # ── STEP 1 — Remove the manual-stop flag ─────────────────────────────────
    # Clears any previous STOP_SERVER.bat state so the watchdog can restart.
    Write-Host ''
    Write-Host '==> Clearing manual stop flag...' -ForegroundColor Cyan
    if (Test-Path -LiteralPath $manualStopFlag) {
        Remove-Item -LiteralPath $manualStopFlag -Force -ErrorAction SilentlyContinue
        Write-Host '    Manual stop flag removed.' -ForegroundColor Green
    } else {
        Write-Host '    No manual stop flag present (OK).' -ForegroundColor Green
    }

    # ── STEP 2 — Pause Scheduled Task during restart ─────────────────────────
    Write-Host '==> Pausing startup task during restart sequence...' -ForegroundColor Cyan
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($task) {
        Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
        Write-Host '    Startup task paused.' -ForegroundColor Green
    } else {
        Write-Host '    Startup task not found.' -ForegroundColor Yellow
    }

    # ── STEP 3 — Stop watchdog first, then server, then browser ──────────────
    Write-Host '==> Stopping existing project processes...' -ForegroundColor Cyan
    $existing = @(Get-AppleCareProcesses)
    if ($existing.Count -gt 0) {
        # Kill watchdog first (wscript), then node, then browsers
        $existing | Sort-Object { if ($_.Name -eq 'wscript.exe') { 0 } elseif ($_.Name -eq 'node.exe') { 1 } else { 2 } } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Milliseconds 600
        Write-Host "    Stopped $($existing.Count) process(es)." -ForegroundColor Green
    } else {
        Write-Host '    No running project processes found (server was already stopped — will start it now).' -ForegroundColor Yellow
    }

    # ── STEP 4 — Wait for port to be free ────────────────────────────────────
    Write-Host "==> Waiting for port $port to be released..." -ForegroundColor Cyan
    $portFreeDeadline = (Get-Date).AddSeconds(15)
    do {
        Start-Sleep -Milliseconds 300
        $portInUse = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    } while ($portInUse -and (Get-Date) -lt $portFreeDeadline)
    if ($portInUse) {
        $ownerPid  = $portInUse.OwningProcess
        $ownerProc = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerPid" -ErrorAction SilentlyContinue
        throw "Port $port is still held by $($ownerProc.Name) (PID $ownerPid) after 15 seconds. Stop that process manually."
    }
    Write-Host "    Port $port is free." -ForegroundColor Green

    # ── STEP 5 — Wait for all project processes to fully exit ─────────────────
    $exitDeadline = (Get-Date).AddSeconds(10)
    do {
        Start-Sleep -Milliseconds 300
        $remaining = @(Get-AppleCareProcesses)
    } while ($remaining.Count -gt 0 -and (Get-Date) -lt $exitDeadline)

    # ── STEP 6 — Start server hidden via Scheduled Task or VBS fallback ──────
    Write-Host '==> Starting Apple Care server (hidden)...' -ForegroundColor Cyan
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($task) {
        Start-ScheduledTask -TaskName $taskName
        Write-Host '    Launched via Windows startup task.' -ForegroundColor Green
    } else {
        # Fallback if task was never installed (e.g. clean machine, INSTALL_AND_START not yet run)
        $nodeCmd  = Get-Command node.exe -ErrorAction SilentlyContinue
        $nodePath = if ($nodeCmd) { $nodeCmd.Source } else { $null }
        if (-not $nodePath) {
            throw 'Node.js is not available. Run INSTALL_AND_START.bat first to complete setup.'
        }
        Start-Process -FilePath $wscriptPath `
            -ArgumentList "`"$runnerPath`" `"$nodePath`" `"$envPath`" `"$serverPath`"" `
            -WorkingDirectory $projectPath
        Write-Host '    Started via VBS runner (startup task not installed; run INSTALL_AND_START.bat to install it).' -ForegroundColor Yellow
    }

    # ── STEP 7 — Wait for /api/health ────────────────────────────────────────
    Write-Host "==> Waiting for server at $localUrl ..." -ForegroundColor Cyan
    $serverReady  = $false
    $healthDeadline = (Get-Date).AddSeconds(90)
    do {
        Start-Sleep -Milliseconds 750
        try {
            $health = Invoke-RestMethod -Uri "$localUrl/api/health" -TimeoutSec 3
            if ($health.status -eq 'ok' -and $health.database -eq 'connected') {
                $serverReady = $true; break
            }
        } catch {}
    } while ((Get-Date) -lt $healthDeadline)
    if (-not $serverReady) {
        throw "The server did not become ready at $localUrl within 90 seconds. Check logs in server\data\logs\app.log."
    }
    Write-Host '    Server is ready.' -ForegroundColor Green

    # ── STEP 8 — Verify single instance ──────────────────────────────────────
    Write-Host '==> Verifying single server instance...' -ForegroundColor Cyan
    $instances = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq 'node.exe' -and ([string]$_.CommandLine).IndexOf($serverPath, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
    if ($instances.Count -eq 1) {
        Write-Host "    Single instance confirmed (PID $($instances[0].ProcessId))." -ForegroundColor Green
    } elseif ($instances.Count -eq 0) {
        throw 'Server process not found after health check passed — unexpected state.'
    } else {
        Write-Host "    WARNING: $($instances.Count) server instances detected. This should not happen." -ForegroundColor Yellow
    }

    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host 'SERVER RESTARTED SUCCESSFULLY' -ForegroundColor Green
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host "Server   : $localUrl"
    Write-Host 'Status   : READY'
    Write-Host 'Database : connected'
    Write-Host 'WhatsApp : reconnecting using saved session (allow 30-60 s)'
    Write-Host '============================================================' -ForegroundColor Green
    exit 0

} catch {
    Write-Host "`nRESTART ERROR: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'The manual-stop flag was cleared. The server may or may not be running.' -ForegroundColor Yellow
    Write-Host 'Run INSTALL_AND_START.bat if the server is in an unknown state.' -ForegroundColor Yellow
    exit 1

} finally {
    if ($lockAcquired -and (Test-Path -LiteralPath $restartLockPath)) {
        Remove-Item -LiteralPath $restartLockPath -Force -ErrorAction SilentlyContinue
    }
}
