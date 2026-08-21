$ErrorActionPreference = 'Stop'
$taskName = 'Apple Care Cloudflare Tunnel'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if (-not $task) {
  Write-Output "Task is not installed: $taskName"
  exit 0
}
Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
Write-Output "Removed Windows auto-start task: $taskName"
