$ErrorActionPreference = 'Stop'
$projectPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$envPath = Join-Path $projectPath '.env'
$logDirectory = Join-Path $projectPath 'server\data\logs'
$logPath = Join-Path $logDirectory 'cloudflare.log'

if (Test-Path -LiteralPath $envPath) {
  foreach ($line in Get-Content -LiteralPath $envPath) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith('#') -or -not $trimmed.Contains('=')) { continue }
    $parts = $trimmed.Split('=', 2)
    $name = $parts[0].Trim()
    $value = $parts[1].Trim().Trim('"').Trim("'")
    if ($name -match '^[A-Za-z_][A-Za-z0-9_]*$') { [Environment]::SetEnvironmentVariable($name, $value, 'Process') }
  }
}

if ($env:WHATSAPP_PROVIDER -ne 'cloud') {
  Write-Output 'Cloudflare Tunnel was not started because WHATSAPP_PROVIDER is not cloud.'
  exit 0
}

$cloudflared = Get-Command cloudflared.exe -ErrorAction SilentlyContinue
$installedPath = 'C:\Program Files (x86)\cloudflared\cloudflared.exe'
$cloudflaredPath = if ($cloudflared) { $cloudflared.Source } elseif (Test-Path -LiteralPath $installedPath) { $installedPath } else { throw 'cloudflared.exe is not installed.' }
New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null

if ($env:CLOUDFLARE_TUNNEL_TOKEN) {
  & $cloudflaredPath tunnel --no-autoupdate --logfile $logPath --loglevel info run --token $env:CLOUDFLARE_TUNNEL_TOKEN
} else {
  & $cloudflaredPath tunnel --no-autoupdate --logfile $logPath --loglevel info --url 'http://127.0.0.1:3000'
}
