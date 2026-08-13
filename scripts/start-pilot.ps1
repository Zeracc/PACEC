[CmdletBinding()]
param(
  [switch]$WithTunnel,
  [switch]$Initialize,
  [switch]$SkipBackup,
  [switch]$SkipBuild,
  [switch]$SuppressTunnelNotice
)

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptRoot
Set-Location -LiteralPath $projectRoot

$envFile = Join-Path $projectRoot '.env'
if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
  throw '.env was not found. Configure it before starting the pilot.'
}

function Get-DotEnvValue {
  param([Parameter(Mandatory)][string]$Name)

  $value = $null
  foreach ($line in Get-Content -LiteralPath $envFile) {
    if ($line -match "^\s*$([regex]::Escape($Name))\s*=(.*)$") {
      $value = $Matches[1].Trim().Trim('"').Trim("'")
    }
  }
  return $value
}

function Invoke-Compose {
  param([Parameter(Mandatory)][string[]]$ComposeArguments)

  & docker compose @script:compose @ComposeArguments
  if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose failed with exit code $LASTEXITCODE."
  }
}

function Assert-Prerequisites {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'docker was not found in PATH.'
  }
  if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) {
    throw 'curl.exe was not found in PATH.'
  }

  $dockerVersion = & docker info --format '{{.ServerVersion}}' 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Docker Desktop is not ready: $dockerVersion"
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

  Write-Output "Preflight: Docker $dockerVersion; Compose $composeVersionText."
}

function Get-OwnedNamedTunnelProcess {
  param(
    $State,
    [Parameter(Mandatory)][string]$RuntimeDirectory,
    [Parameter(Mandatory)][string]$ExpectedTokenFile
  )

  if (
    -not $State -or
    $State.project -ne 'pacec-pilot' -or
    $State.kind -ne 'named-tunnel' -or
    -not $State.pid -or
    -not $State.pidFile
  ) {
    return $null
  }
  $pidFile = [System.IO.Path]::GetFullPath([string]$State.pidFile)
  $runtimeRoot = [System.IO.Path]::GetFullPath($RuntimeDirectory).TrimEnd(
    [System.IO.Path]::DirectorySeparatorChar,
    [System.IO.Path]::AltDirectorySeparatorChar
  ) + [System.IO.Path]::DirectorySeparatorChar
  if (
    -not $pidFile.StartsWith($runtimeRoot, [System.StringComparison]::OrdinalIgnoreCase) -or
    [System.IO.Path]::GetFileName($pidFile) -notmatch '^cloudflared-named-[a-f0-9]{32}\.pid$' -or
    -not (Test-Path -LiteralPath $pidFile -PathType Leaf)
  ) {
    return $null
  }
  $pidFileValue = (Get-Content -LiteralPath $pidFile -Raw).Trim()
  if ($pidFileValue -notmatch '^\d+$' -or [int]$pidFileValue -ne [int]$State.pid) {
    return $null
  }
  $process = Get-CimInstance Win32_Process `
    -Filter "ProcessId = $([int]$State.pid)" `
    -ErrorAction SilentlyContinue
  if (
    $process -and
    $process.Name -ieq 'cloudflared.exe' -and
    $process.CommandLine -match '(?i)\btunnel\b' -and
    $process.CommandLine -match '(?i)\brun\b' -and
    $process.CommandLine -match [regex]::Escape($pidFile) -and
    $process.CommandLine -match [regex]::Escape($ExpectedTokenFile)
  ) {
    return $process
  }
  return $null
}

function Test-WebhookIngress {
  param(
    [Parameter(Mandatory)][string]$Origin,
    [Parameter(Mandatory)][string]$HeadersPath
  )

  Remove-Item -LiteralPath $HeadersPath -Force -ErrorAction SilentlyContinue
  $status = & curl.exe `
    --silent `
    --output NUL `
    --dump-header $HeadersPath `
    --write-out '%{http_code}' `
    --connect-timeout 5 `
    --max-time 10 `
    "$Origin/" 2>$null
  return (
    $LASTEXITCODE -eq 0 -and
    $status -eq '404' -and
    (Test-Path -LiteralPath $HeadersPath -PathType Leaf) -and
    (Select-String -LiteralPath $HeadersPath -Pattern '^X-PACEC-Edge:\s*webhook-only' -Quiet)
  )
}

function Set-UazapiWebhook {
  param(
    [Parameter(Mandatory)][string]$Origin,
    [Parameter(Mandatory)][string]$BaseUrl,
    [Parameter(Mandatory)][string]$Token,
    [Parameter(Mandatory)][string]$InstanceId,
    [Parameter(Mandatory)][string]$RouteSecret
  )

  $webhookUrl = '{0}/api/webhooks/whatsapp/uazapi/{1}/{2}' -f @(
    $Origin,
    [uri]::EscapeDataString($InstanceId),
    [uri]::EscapeDataString($RouteSecret)
  )
  $headers = @{ token = $Token }
  $payload = @{
    enabled = $true
    url = $webhookUrl
    events = @('messages', 'messages_update', 'connection')
    excludeMessages = @('wasSentByApi')
    addUrlEvents = $false
    addUrlTypesMessages = $false
  } | ConvertTo-Json -Depth 4

  $null = Invoke-RestMethod `
    -Method Post `
    -Uri "$($BaseUrl.TrimEnd('/'))/webhook" `
    -Headers $headers `
    -ContentType 'application/json' `
    -Body $payload `
    -TimeoutSec 20
  $configuredWebhooks = @(
    Invoke-RestMethod `
      -Method Get `
      -Uri "$($BaseUrl.TrimEnd('/'))/webhook" `
      -Headers $headers `
      -TimeoutSec 20
  )
  $matchingWebhook = $configuredWebhooks |
    Where-Object { $_.enabled -eq $true -and $_.url -eq $webhookUrl } |
    Select-Object -First 1
  if (-not $matchingWebhook) {
    throw 'Uazapi did not return the expected enabled webhook after the update.'
  }
}

Assert-Prerequisites

$pilotPort = 8080
$configuredPort = Get-DotEnvValue -Name 'PILOT_HTTP_PORT'
if ($configuredPort) {
  if (
    $configuredPort -notmatch '^\d+$' -or
    [int]$configuredPort -lt 1 -or
    [int]$configuredPort -gt 65535
  ) {
    throw 'PILOT_HTTP_PORT must be an integer from 1 through 65535.'
  }
  $pilotPort = [int]$configuredPort
}

$webhookPort = 8081
$configuredWebhookPort = Get-DotEnvValue -Name 'PILOT_WEBHOOK_HTTP_PORT'
if ($configuredWebhookPort) {
  if (
    $configuredWebhookPort -notmatch '^\d+$' -or
    [int]$configuredWebhookPort -lt 1 -or
    [int]$configuredWebhookPort -gt 65535
  ) {
    throw 'PILOT_WEBHOOK_HTTP_PORT must be an integer from 1 through 65535.'
  }
  $webhookPort = [int]$configuredWebhookPort
}

$ocrEnabled = (Get-DotEnvValue -Name 'OCR_PROVIDER') -eq 'paddleocr'
$compose = @(
  '--env-file', '.env',
  '-p', 'pacec-pilot',
  '-f', 'docker-compose.yml',
  '-f', 'docker-compose.pilot.yml',
  '--profile', 'full'
)
if ($ocrEnabled) {
  $compose += @('--profile', 'ocr')
}

Write-Output '[1/6] Validating the pilot Compose configuration...'
Invoke-Compose -ComposeArguments @('config', '--quiet')
if (-not $ocrEnabled) {
  $composeWithOcr = @(
    '--env-file', '.env',
    '-p', 'pacec-pilot',
    '-f', 'docker-compose.yml',
    '-f', 'docker-compose.pilot.yml',
    '--profile', 'ocr'
  )
  & docker compose @composeWithOcr stop ocr | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not stop a stale pilot OCR container.'
  }
}

Write-Output '[2/6] Starting PostgreSQL and Redis...'
Invoke-Compose -ComposeArguments @(
  'up', '-d', '--wait', '--wait-timeout', '120', 'postgres', 'redis'
)

if (-not $SkipBuild) {
  Write-Output '[3/6] Building the current application images (Docker cache is reused)...'
  $buildServices = @('api', 'worker', 'web')
  if ($ocrEnabled) {
    $buildServices += 'ocr'
  }
  Invoke-Compose -ComposeArguments (@('build') + $buildServices)
} else {
  Write-Warning '[3/6] Image build was explicitly skipped.'
}

if (-not $SkipBackup) {
  Write-Output '[4/6] Creating and validating a pilot database backup before migrations...'
  & powershell.exe `
    -NoProfile `
    -ExecutionPolicy Bypass `
    -File .\scripts\backup-pilot-postgres.ps1
  if ($LASTEXITCODE -ne 0) {
    throw "Pilot backup failed with exit code $LASTEXITCODE."
  }
} else {
  Write-Warning '[4/6] Database backup was explicitly skipped.'
}

Write-Output '[5/6] Stopping application services and applying idempotent migrations...'
$applicationServices = @('proxy', 'web', 'api', 'worker')
if ($ocrEnabled) {
  $applicationServices += 'ocr'
}
Invoke-Compose -ComposeArguments (@('stop') + $applicationServices)
Invoke-Compose -ComposeArguments @(
  'run', '--rm', 'api', 'bun', 'run', 'db:deploy'
)

if ($Initialize) {
  Write-Output 'Initializing the pilot organization (one-time operation)...'
  if ((Get-DotEnvValue -Name 'ALLOW_PILOT_CONFIGURATION') -ne 'true') {
    throw 'Set ALLOW_PILOT_CONFIGURATION=true before using -Initialize.'
  }
  Invoke-Compose -ComposeArguments @(
    'run', '--rm',
    '-e', 'ALLOW_PILOT_CONFIGURATION=true',
    'api', 'bun', 'run', 'pilot:configure'
  )
}

Write-Output '[6/6] Starting the complete pilot stack and waiting for health checks...'
Invoke-Compose -ComposeArguments @(
  'up', '-d', '--wait', '--wait-timeout', '300'
)

$readyUrl = "http://127.0.0.1:$pilotPort/api/ready"
$lastReadinessError = $null
$ready = $false
for ($attempt = 1; $attempt -le 30; $attempt += 1) {
  try {
    $response = Invoke-RestMethod -Uri $readyUrl -TimeoutSec 5
    if ($response.status -eq 'ready') {
      $ready = $true
      break
    }
    $lastReadinessError = "Unexpected status: $($response.status)"
  } catch {
    $lastReadinessError = $_.Exception.Message
  }
  Start-Sleep -Seconds 2
}

& docker compose @compose ps
if (-not $ready) {
  throw "Pilot readiness failed at $readyUrl. Last error: $lastReadinessError"
}

Write-Output ''
Write-Output 'PACEC pilot is locally ready.'
Write-Output "Panel:     http://localhost:$pilotPort"
Write-Output "Readiness: $readyUrl"
if ($ocrEnabled) {
  Write-Output 'OCR:       PaddleOCR container is healthy.'
}

if (-not $WithTunnel) {
  if (-not $SuppressTunnelNotice) {
    Write-Output ''
    Write-Output 'Local-only startup completed; no public Tunnel was requested.'
    Write-Output 'Without a domain, use: .\scripts\start-pilot-quick-tunnel.ps1'
    Write-Output 'With a domain and Published Application, use: .\scripts\start-pilot.ps1 -WithTunnel'
  }
  exit 0
}

$pilotWebhookOrigin = Get-DotEnvValue -Name 'PILOT_WEBHOOK_ORIGIN'
if (-not $pilotWebhookOrigin -or $pilotWebhookOrigin -notmatch '^https://[^/]+/?$') {
  throw 'PILOT_WEBHOOK_ORIGIN must contain the fixed HTTPS webhook hostname.'
}
if ($pilotWebhookOrigin -match '\.trycloudflare\.com/?$') {
  throw 'PILOT_WEBHOOK_ORIGIN cannot be a disposable Quick Tunnel hostname.'
}
$pilotWebhookOrigin = $pilotWebhookOrigin.TrimEnd('/')

$tokenFileSetting = Get-DotEnvValue -Name 'PILOT_CLOUDFLARE_TUNNEL_TOKEN_FILE'
if (-not $tokenFileSetting) {
  throw 'Set PILOT_CLOUDFLARE_TUNNEL_TOKEN_FILE in .env for the named Tunnel.'
}
$tokenFile = $tokenFileSetting
if (-not [System.IO.Path]::IsPathRooted($tokenFile)) {
  $tokenFile = Join-Path $projectRoot $tokenFile
}
if (-not (Test-Path -LiteralPath $tokenFile -PathType Leaf)) {
  throw "Cloudflare Tunnel token file was not found: $tokenFile"
}
if ((Get-Item -LiteralPath $tokenFile).Length -le 0) {
  throw "Cloudflare Tunnel token file is empty: $tokenFile"
}
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  throw 'cloudflared was not found in PATH.'
}

$runtimeDirectory = Join-Path $projectRoot '.runtime'
New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
$namedStatePath = Join-Path $runtimeDirectory 'cloudflared-named-state.json'
$previousNamedState = $null
if (Test-Path -LiteralPath $namedStatePath -PathType Leaf) {
  try {
    $previousNamedState = Get-Content -LiteralPath $namedStatePath -Raw | ConvertFrom-Json
  } catch {
    Write-Warning 'The previous PACEC named Tunnel state is invalid; no process will be inferred from it.'
  }
}
$previousNamedProcess = Get-OwnedNamedTunnelProcess `
  -State $previousNamedState `
  -RuntimeDirectory $runtimeDirectory `
  -ExpectedTokenFile ([System.IO.Path]::GetFullPath($tokenFile))
$localHeadersPath = Join-Path $runtimeDirectory 'webhook-local.headers.tmp'
$localWebhookStatus = & curl.exe `
  --silent `
  --output NUL `
  --dump-header $localHeadersPath `
  --write-out '%{http_code}' `
  --max-time 10 `
  "http://127.0.0.1:$webhookPort/"
if (
  $LASTEXITCODE -ne 0 -or
  $localWebhookStatus -ne '404' -or
  -not (Select-String -LiteralPath $localHeadersPath -Pattern '^X-PACEC-Edge:\s*webhook-only' -Quiet)
) {
  throw "Webhook-only local ingress on port $webhookPort did not return the expected PACEC edge response."
}
Remove-Item -LiteralPath $localHeadersPath -Force -ErrorAction SilentlyContinue

$existingHeadersPath = Join-Path $runtimeDirectory 'cloudflared-named-existing.headers.tmp'
$existingStatus = & curl.exe `
  --silent `
  --output NUL `
  --dump-header $existingHeadersPath `
  --write-out '%{http_code}' `
  --connect-timeout 5 `
  --max-time 10 `
  "$pilotWebhookOrigin/" 2>$null
if (
  $LASTEXITCODE -eq 0 -and
  $existingStatus -eq '404' -and
  (Select-String -LiteralPath $existingHeadersPath -Pattern '^X-PACEC-Edge:\s*webhook-only' -Quiet)
) {
  Remove-Item -LiteralPath $existingHeadersPath -Force -ErrorAction SilentlyContinue
  Set-UazapiWebhook `
    -Origin $pilotWebhookOrigin `
    -BaseUrl (Get-DotEnvValue -Name 'UAZAPI_BASE_URL') `
    -Token (Get-DotEnvValue -Name 'UAZAPI_TOKEN') `
    -InstanceId (Get-DotEnvValue -Name 'UAZAPI_INSTANCE_ID') `
    -RouteSecret (Get-DotEnvValue -Name 'UAZAPI_WEBHOOK_SECRET')
  Write-Output "Webhook origin: $pilotWebhookOrigin"
  Write-Output 'Tunnel:         existing named connector is reachable'
  Write-Output 'Webhook:        updated and read back from Uazapi (secret omitted)'
  Write-Output 'Security:       only the webhook ingress is published on this hostname.'
  exit 0
}
Remove-Item -LiteralPath $existingHeadersPath -Force -ErrorAction SilentlyContinue

$namedRunId = [guid]::NewGuid().ToString('N')
$namedPidFile = Join-Path $runtimeDirectory "cloudflared-named-$namedRunId.pid"
$stdoutLog = Join-Path $runtimeDirectory "cloudflared-named-$namedRunId.out.log"
$stderrLog = Join-Path $runtimeDirectory "cloudflared-named-$namedRunId.err.log"
Remove-Item -LiteralPath $stdoutLog, $stderrLog -Force -ErrorAction SilentlyContinue

$cloudflaredPath = (Get-Command cloudflared).Source
$tunnelProcess = Start-Process `
  -FilePath $cloudflaredPath `
  -ArgumentList @(
    'tunnel',
    'run',
    "--token-file=`"$tokenFile`"",
    "--pidfile=`"$namedPidFile`""
  ) `
  -WindowStyle Hidden `
  -RedirectStandardOutput $stdoutLog `
  -RedirectStandardError $stderrLog `
  -PassThru

$publicReady = $false
$lastPublicStatus = $null
for ($attempt = 1; $attempt -le 60; $attempt += 1) {
  if ($tunnelProcess.HasExited) {
    break
  }
  $headersPath = Join-Path $runtimeDirectory 'cloudflared-named.headers.tmp'
  $status = & curl.exe `
    --silent `
    --show-error `
    --output NUL `
    --dump-header $headersPath `
    --write-out '%{http_code}' `
    --connect-timeout 5 `
    --max-time 10 `
    "$pilotWebhookOrigin/" 2>$null
  $lastPublicStatus = $status
  if (
    $LASTEXITCODE -eq 0 -and
    $status -eq '404' -and
    (Test-Path -LiteralPath $headersPath) -and
    (Select-String -LiteralPath $headersPath -Pattern '^X-PACEC-Edge:\s*webhook-only' -Quiet)
  ) {
    $publicReady = $true
    break
  }
  Start-Sleep -Seconds 3
}

if (-not $publicReady) {
  if (-not $tunnelProcess.HasExited) {
    Stop-Process -Id $tunnelProcess.Id -ErrorAction SilentlyContinue
  }
  throw "Named Tunnel did not expose the webhook-only ingress. Last HTTP status: $lastPublicStatus. Check $stderrLog and point the Published Application to http://localhost:$webhookPort."
}

try {
  Set-UazapiWebhook `
    -Origin $pilotWebhookOrigin `
    -BaseUrl (Get-DotEnvValue -Name 'UAZAPI_BASE_URL') `
    -Token (Get-DotEnvValue -Name 'UAZAPI_TOKEN') `
    -InstanceId (Get-DotEnvValue -Name 'UAZAPI_INSTANCE_ID') `
    -RouteSecret (Get-DotEnvValue -Name 'UAZAPI_WEBHOOK_SECRET')
} catch {
  if (-not $tunnelProcess.HasExited) {
    Stop-Process -Id $tunnelProcess.Id -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $namedPidFile -Force -ErrorAction SilentlyContinue
  throw "Named Tunnel is reachable, but Uazapi webhook update/verification failed: $($_.Exception.Message)"
}

$namedState = [ordered]@{
  schemaVersion = 1
  project = 'pacec-pilot'
  kind = 'named-tunnel'
  pid = $tunnelProcess.Id
  pidFile = $namedPidFile
  tokenFile = [System.IO.Path]::GetFullPath($tokenFile)
  origin = $pilotWebhookOrigin
  stdoutLog = $stdoutLog
  stderrLog = $stderrLog
  startedAt = (Get-Date).ToUniversalTime().ToString('o')
  webhookVerified = $true
  publicVerified = $true
}
$namedStateTemporaryPath = "$namedStatePath.tmp"
$namedState | ConvertTo-Json | Set-Content -LiteralPath $namedStateTemporaryPath -Encoding utf8
Move-Item -LiteralPath $namedStateTemporaryPath -Destination $namedStatePath -Force
if (
  $previousNamedProcess -and
  [int]$previousNamedProcess.ProcessId -ne [int]$tunnelProcess.Id
) {
  Stop-Process -Id $previousNamedProcess.ProcessId -ErrorAction SilentlyContinue
  if ($previousNamedState.pidFile) {
    Remove-Item -LiteralPath ([string]$previousNamedState.pidFile) -Force -ErrorAction SilentlyContinue
  }
}

Write-Output "Webhook origin: $pilotWebhookOrigin"
Write-Output "Tunnel:         named connector running (PID $($tunnelProcess.Id))"
Write-Output 'Webhook:        updated and read back from Uazapi (secret omitted)'
Write-Output 'Security:       only the webhook ingress is published on this hostname.'
