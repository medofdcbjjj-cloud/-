$ErrorActionPreference = 'Stop'
$taskName = 'Apple Care Local Server'
Start-ScheduledTask -TaskName $taskName
Write-Output "Started: $taskName"
