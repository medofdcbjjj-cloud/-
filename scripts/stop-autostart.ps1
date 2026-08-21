$ErrorActionPreference = 'Stop'
$taskName = 'Apple Care Local Server'
Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Write-Output "Stopped: $taskName"
