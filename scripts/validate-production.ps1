[CmdletBinding()]
param(
  [string]$EnvFile = '.env'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

if (-not (Test-Path -LiteralPath $EnvFile)) {
  throw "Environment file was not found: $EnvFile"
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'docker was not found in PATH.'
}
$composeVersionText = (& docker compose version --short 2>&1).Trim()
if ($LASTEXITCODE -ne 0) {
  throw "Docker Compose is unavailable: $composeVersionText"
}
try {
  $composeVersion = [version](($composeVersionText.TrimStart('v') -split '-', 2)[0])
} catch {
  throw "Could not parse Docker Compose version: $composeVersionText"
}
if ($composeVersion -lt [version]'2.24.4') {
  throw "Docker Compose 2.24.4 or newer is required; found $composeVersionText."
}

$values = @{}
foreach ($line in Get-Content -LiteralPath $EnvFile) {
  if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
    $value = $Matches[2].Trim()
    if ($value.Length -ge 2 -and (
      ($value.StartsWith('"') -and $value.EndsWith('"')) -or
      ($value.StartsWith("'") -and $value.EndsWith("'"))
    )) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    $values[$Matches[1]] = $value
  }
}

if (-not [string]::IsNullOrWhiteSpace($values['PACEC_SECRETS_DIRECTORY'])) {
  throw 'Docker Secrets deployment is experimental and not supported by the canonical production validator. Keep PACEC_SECRETS_DIRECTORY unset and use the protected .env flow.'
}

function Require-Secret {
  param([string]$Name, [int]$MinimumLength = 1)
  $value = $values[$Name]
  if ([string]::IsNullOrWhiteSpace($value) -or
      $value -match 'replace-with|<.+>|your-' -or
      $value.Length -lt $MinimumLength) {
    throw "$Name is missing, is a placeholder, or is too short."
  }
}

$required = @(
  'PRODUCTION_ORIGIN', 'PRODUCTION_POSTGRES_PASSWORD', 'JWT_SECRET',
  'ENCRYPTION_KEY', 'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET',
  'PADDLEOCR_API_TOKEN', 'DISCORD_ALERT_WEBHOOK_URL'
)
foreach ($name in $required) { Require-Secret $name }
Require-Secret 'JWT_SECRET' 32
if (-not [string]::IsNullOrWhiteSpace($values['UAZAPI_WEBHOOK_SECRET'])) {
  Require-Secret 'UAZAPI_WEBHOOK_SECRET' 32
  Require-Secret 'UAZAPI_INSTANCE_ID'
}
if (-not [string]::IsNullOrWhiteSpace($values['META_APP_SECRET']) -or
    -not [string]::IsNullOrWhiteSpace($values['META_WEBHOOK_VERIFY_TOKEN'])) {
  Require-Secret 'META_APP_SECRET' 16
  Require-Secret 'META_WEBHOOK_VERIFY_TOKEN' 16
}
Require-Secret 'PADDLEOCR_API_TOKEN' 24
if (-not [string]::IsNullOrWhiteSpace($values['UAZAPI_WEBHOOK_HMAC_SECRET'])) {
  Require-Secret 'UAZAPI_WEBHOOK_HMAC_SECRET' 32
}

try {
  $discordWebhook = [Uri]$values['DISCORD_ALERT_WEBHOOK_URL']
  if ($discordWebhook.Scheme -ne 'https' -or
      $discordWebhook.Host -notin @('discord.com', 'discordapp.com') -or
      -not $discordWebhook.AbsolutePath.StartsWith('/api/webhooks/')) {
    throw 'invalid Discord host'
  }
} catch {
  throw 'DISCORD_ALERT_WEBHOOK_URL must be an HTTPS webhook hosted by discord.com.'
}

if ($values['PRODUCTION_ORIGIN'] -notmatch '^https://[^/]+$') {
  throw 'PRODUCTION_ORIGIN must be an HTTPS origin without a path or trailing slash.'
}
try {
  if ([Convert]::FromBase64String($values['ENCRYPTION_KEY']).Length -ne 32) {
    throw 'invalid length'
  }
} catch {
  throw 'ENCRYPTION_KEY must be exactly 32 bytes encoded as base64.'
}

$dockerIgnore = Get-Content -LiteralPath '.dockerignore' -Raw
foreach ($requiredPattern in @(
    '.env', '.env.*', '.runtime', '.secrets', 'backups', '*.dump', '*.dump.enc'
  )) {
  if ($dockerIgnore -notmatch "(?m)^$([regex]::Escape($requiredPattern))$") {
    throw ".dockerignore must exclude $requiredPattern from Docker build contexts."
  }
}

$compose = @(
  '--env-file', $EnvFile,
  '-p', 'pacec-production',
  '-f', 'docker-compose.yml',
  '-f', 'deploy/docker-compose.production.yml',
  '--profile', 'full', '--profile', 'ocr', 'config', '--quiet'
)
& docker compose @compose
if ($LASTEXITCODE -ne 0) {
  throw "Docker Compose production validation failed (exit code $LASTEXITCODE)."
}

Write-Output 'Production configuration passed local secret and Compose validation.'
Write-Output 'This does not validate the external HTTPS tunnel, WAF, R2 public access block, backup restore, or legal retention policy.'
