$ErrorActionPreference = 'Stop'
$taskName = 'Apple Care Local Server'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Output "Removed Windows auto-start task: $taskName"
} else {
  Write-Output "Auto-start task is not installed."
}
