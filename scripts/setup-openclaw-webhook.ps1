param(
  [string]$AgentId = 'main',
  [string]$GatewayUrl = 'http://127.0.0.1:18789/hooks/agent'
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $repositoryRoot '.env'
if (-not (Test-Path -LiteralPath $envPath)) {
  throw '.env does not exist. Copy .env.example to .env before running this setup.'
}

function Get-DotEnvValue([string]$Name) {
  $entry = Get-Content -LiteralPath $envPath | Where-Object { $_ -like "$Name=*" } | Select-Object -First 1
  if (-not $entry) { return $null }
  return $entry.Substring($Name.Length + 1)
}

function Set-DotEnvValue([string]$Name, [string]$Value) {
  $content = [IO.File]::ReadAllText($envPath)
  $pattern = "(?m)^$([Regex]::Escape($Name))=.*$"
  $line = "$Name=$Value"
  if ([Regex]::IsMatch($content, $pattern)) {
    $content = [Regex]::Replace($content, $pattern, $line)
  } else {
    if ($content.Length -gt 0 -and -not $content.EndsWith([Environment]::NewLine)) { $content += [Environment]::NewLine }
    $content += $line + [Environment]::NewLine
  }
  [IO.File]::WriteAllText($envPath, $content)
}

$hookToken = Get-DotEnvValue 'OPENCLAW_WEBHOOK_TOKEN'
if (-not $hookToken -or $hookToken.Length -lt 32) {
  $bytes = New-Object byte[] 48
  $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $generator.GetBytes($bytes)
  } finally {
    $generator.Dispose()
  }
  $hookToken = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

Set-DotEnvValue 'OPENCLAW_WEBHOOK_URL' $GatewayUrl
Set-DotEnvValue 'OPENCLAW_WEBHOOK_TOKEN' $hookToken
Set-DotEnvValue 'OPENCLAW_WEBHOOK_AGENT_ID' $AgentId

& openclaw config set hooks.enabled true --strict-json
if ($LASTEXITCODE -ne 0) { throw 'Failed to enable OpenClaw hooks.' }
& openclaw config set hooks.token $hookToken
if ($LASTEXITCODE -ne 0) { throw 'Failed to configure the OpenClaw hook token.' }
& openclaw config set hooks.path /hooks
if ($LASTEXITCODE -ne 0) { throw 'Failed to configure the OpenClaw hook path.' }
$agentIds = (ConvertTo-Json -Compress @($AgentId)).Replace('"', '\"')
& openclaw config set hooks.allowedAgentIds $agentIds --strict-json
if ($LASTEXITCODE -ne 0) { throw 'Failed to configure the OpenClaw hook agent allowlist.' }
& openclaw config set hooks.allowRequestSessionKey false --strict-json
if ($LASTEXITCODE -ne 0) { throw 'Failed to disable caller-controlled hook session keys.' }
& openclaw gateway restart
if ($LASTEXITCODE -ne 0) { throw 'OpenClaw was configured, but its Gateway could not be restarted.' }

Write-Host 'OpenClaw hooks and ApplyKestrel .env are configured.'
Write-Host 'Restart pnpm dev:api and pnpm dev:worker to enable webhook delivery.'
