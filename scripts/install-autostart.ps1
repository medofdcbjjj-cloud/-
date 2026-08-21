param(
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$taskName = 'Apple Care Local Server'
$projectPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$serverPath = Join-Path $projectPath 'server\index.js'
$envPath = Join-Path $projectPath '.env'
$runnerPath = Join-Path $projectPath 'scripts\run-autostart-hidden.vbs'
$wscriptPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

if (-not (Test-Path -LiteralPath $runnerPath)) { throw "Hidden startup runner was not found: $runnerPath" }

if (-not $SkipBuild) {
  Push-Location $projectPath
  try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed; auto-start was not installed.' }
  } finally {
    Pop-Location
  }
}

$action = New-ScheduledTaskAction -Execute $wscriptPath -Argument "`"$runnerPath`" `"$nodePath`" `"$envPath`" `"$serverPath`"" -WorkingDirectory $projectPath
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -Hidden `
  -RestartCount 99 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Runs the Apple Care dashboard, local API, and WhatsApp bot invisibly at Windows logon.' -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Output "Installed Windows auto-start task: $taskName"
