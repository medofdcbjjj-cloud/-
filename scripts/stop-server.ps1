#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# ── Paths ────────────────────────────────────────────────────────────────────
$taskName       = 'Apple Care Local Server'
$projectPath    = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$serverPath     = Join-Path $projectPath 'server\index.js'
$runnerPath     = Join-Path $projectPath 'scripts\run-autostart-hidden.vbs'
$dataPath       = Join-Path $projectPath 'server\data'
$manualStopFlag = Join-Path $dataPath 'manual-stop.flag'
$sessionPath    = Join-Path $dataPath 'whatsapp-session\session-apple-care'
$siteBrowserPath = Join-Path $env:LOCALAPPDATA 'Apple Care\Browser'

# ── Process detection (project-specific only) ────────────────────────────────
function Get-AppleCareProcesses {
    @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        ($_.Name -eq 'node.exe'    -and ([string]$_.CommandLine).IndexOf($serverPath,  [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
        ($_.Name -eq 'wscript.exe' -and ([string]$_.CommandLine).IndexOf($runnerPath,  [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
        ($_.Name -in @('chrome.exe','msedge.exe') -and (
            ([string]$_.CommandLine).IndexOf($sessionPath,    [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
            ([string]$_.CommandLine).IndexOf($siteBrowserPath,[StringComparison]::OrdinalIgnoreCase) -ge 0
        ))
    })
}

try {
    Set-Location -LiteralPath $projectPath

    # ── STEP 1 — Write manual-stop flag FIRST ────────────────────────────────
    # The watchdog (run-autostart-hidden.vbs) checks this flag before every
    # restart attempt.  Writing it first ensures no automatic restart happens
    # even if the watchdog outlives the kill command below.
    Write-Host ''
    Write-Host '==> Writing manual stop flag...' -ForegroundColor Cyan
    New-Item -ItemType Directory -Path $dataPath -Force | Out-Null
    [IO.File]::WriteAllText($manualStopFlag, "Manual stop requested at $(Get-Date -Format 'o')`n")
    Write-Host '    Flag written.' -ForegroundColor Green

    # ── STEP 2 — Pause the Windows Scheduled Task ────────────────────────────
    # This prevents Task Scheduler from spawning a new VBS instance.
    # The task is NOT deleted — it resumes on the next Windows restart.
    Write-Host '==> Pausing Windows startup task (will resume on next Windows restart)...' -ForegroundColor Cyan
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($task) {
        Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
        Write-Host '    Startup task paused.' -ForegroundColor Green
    } else {
        Write-Host '    Startup task not installed (OK).' -ForegroundColor Yellow
    }

    # ── STEP 3 — Stop the watchdog (wscript.exe) first ───────────────────────
    # Killing the watchdog before the server prevents any race where the
    # watchdog restarts a new node process immediately after we kill the old one.
    Write-Host '==> Stopping watchdog process...' -ForegroundColor Cyan
    $watchdogs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq 'wscript.exe' -and ([string]$_.CommandLine).IndexOf($runnerPath, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
    if ($watchdogs.Count -gt 0) {
        $watchdogs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Write-Host "    Stopped $($watchdogs.Count) watchdog process(es)." -ForegroundColor Green
    } else {
        Write-Host '    No watchdog process found.' -ForegroundColor Yellow
    }

    # ── STEP 4 — Stop the Node.js server ────────────────────────────────────
    Write-Host '==> Stopping Apple Care server process...' -ForegroundColor Cyan
    $servers = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq 'node.exe' -and ([string]$_.CommandLine).IndexOf($serverPath, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
    if ($servers.Count -gt 0) {
        $servers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Write-Host "    Stopped $($servers.Count) server process(es)." -ForegroundColor Green
    } else {
        Write-Host '    No server process found (already stopped).' -ForegroundColor Yellow
    }

    # ── STEP 5 — Stop WhatsApp browser (no logout, session preserved) ────────
    Write-Host '==> Releasing WhatsApp browser (session is NOT cleared)...' -ForegroundColor Cyan
    $browsers = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -in @('chrome.exe','msedge.exe') -and (
            ([string]$_.CommandLine).IndexOf($sessionPath,     [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
            ([string]$_.CommandLine).IndexOf($siteBrowserPath, [StringComparison]::OrdinalIgnoreCase) -ge 0
        )
    })
    if ($browsers.Count -gt 0) {
        $browsers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Milliseconds 800
        Write-Host "    Closed $($browsers.Count) browser process(es)." -ForegroundColor Green
    } else {
        Write-Host '    No WhatsApp browser process found.' -ForegroundColor Yellow
    }

    # ── STEP 6 — Verify all project processes are gone ──────────────────────
    Write-Host '==> Verifying all project processes have stopped...' -ForegroundColor Cyan
    $deadline = (Get-Date).AddSeconds(10)
    do {
        Start-Sleep -Milliseconds 400
        $remaining = @(Get-AppleCareProcesses)
    } while ($remaining.Count -gt 0 -and (Get-Date) -lt $deadline)

    if ($remaining.Count -gt 0) {
        $details = ($remaining | ForEach-Object { "$($_.Name) (PID $($_.ProcessId))" }) -join ', '
        Write-Host "    WARNING: The following processes are still running: $details" -ForegroundColor Yellow
        Write-Host '    The manual-stop flag is still set — auto-restart is blocked.' -ForegroundColor Yellow
    } else {
        Write-Host '    All project processes stopped cleanly.' -ForegroundColor Green
    }

    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host 'SERVER STOPPED' -ForegroundColor Green
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host 'Status     : STOPPED'
    Write-Host 'Database   : SAFE — not modified'
    Write-Host 'Session    : SAFE — not cleared'
    Write-Host 'Startup    : PAUSED — resumes automatically on next Windows restart'
    Write-Host 'To restart : run RESTART_SERVER.bat'
    Write-Host '============================================================' -ForegroundColor Green
    exit 0

} catch {
    Write-Host "`nSTOP ERROR: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Database and WhatsApp session were not modified.' -ForegroundColor Yellow
    exit 1
}
