[CmdletBinding()]
param(
  [switch]$SkipBackup,
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptRoot
Set-Location -LiteralPath $projectRoot

function Read-DotEnv {
  param([Parameter(Mandatory)][string]$Path)

  $values = @{}
  foreach ($line in Get-Content -LiteralPath $Path) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith('#')) {
      continue
    }
    $separator = $trimmed.IndexOf('=')
    if ($separator -lt 1) {
      continue
    }
    $name = $trimmed.Substring(0, $separator).Trim()
    $value = $trimmed.Substring($separator + 1).Trim()
    if (
      $value.Length -ge 2 -and
      (($value.StartsWith('"') -and $value.EndsWith('"')) -or
        ($value.StartsWith("'") -and $value.EndsWith("'")))
    ) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    $values[$name] = $value
  }
  return $values
}

function Get-OwnedTunnelProcess {
  param($State)

  if (
    -not $State -or
    -not $State.pid -or
    -not $State.pidFile -or
    -not $State.origin -or
    $State.origin -notmatch '^https://[a-z0-9-]+\.trycloudflare\.com/?$'
  ) {
    return $null
  }
  if ($State.project -and $State.project -ne 'pacec-pilot') {
    return $null
  }
  if ($State.kind -and $State.kind -ne 'quick-tunnel') {
    return $null
  }

  $pidFile = [System.IO.Path]::GetFullPath([string]$State.pidFile)
  $runtimeRoot = [System.IO.Path]::GetFullPath($script:runtimeDirectory).TrimEnd(
    [System.IO.Path]::DirectorySeparatorChar,
    [System.IO.Path]::AltDirectorySeparatorChar
  ) + [System.IO.Path]::DirectorySeparatorChar
  if (
    -not $pidFile.StartsWith($runtimeRoot, [System.StringComparison]::OrdinalIgnoreCase) -or
    [System.IO.Path]::GetFileName($pidFile) -notmatch '^cloudflared-quick-[a-f0-9]{32}\.pid$' -or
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
    $process.CommandLine -match [regex]::Escape("http://127.0.0.1:$script:pilotPort") -and
    $process.CommandLine -match [regex]::Escape($pidFile)
  ) {
    return $process
  }
  return $null
}

function Get-AuthoritativeDnsServers {
  $nameServers = @(
    Resolve-DnsName `
      -Name 'trycloudflare.com' `
      -Type NS `
      -Server '1.1.1.1' `
      -DnsOnly `
      -QuickTimeout `
      -ErrorAction Stop |
      Where-Object { $_.NameHost } |
      Select-Object -ExpandProperty NameHost -Unique
  )
  $addresses = foreach ($nameServer in $nameServers) {
    Resolve-DnsName `
      -Name $nameServer `
      -Type A `
      -Server '1.1.1.1' `
      -DnsOnly `
      -QuickTimeout `
      -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress } |
      Select-Object -ExpandProperty IPAddress
  }
  return @($addresses | Select-Object -Unique)
}

function Wait-AuthoritativeDns {
  param(
    [Parameter(Mandatory)][string]$Hostname,
    [Parameter(Mandatory)][string[]]$DnsServers,
    [Parameter(Mandatory)][System.Diagnostics.Process]$TunnelProcess,
    [int]$TimeoutSeconds = 180
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if ($TunnelProcess.HasExited) {
      throw "cloudflared exited with code $($TunnelProcess.ExitCode) while authoritative DNS was pending."
    }
    foreach ($dnsServer in $DnsServers) {
      $addresses = @(
        Resolve-DnsName `
          -Name $Hostname `
          -Type A `
          -Server $dnsServer `
          -DnsOnly `
          -QuickTimeout `
          -ErrorAction SilentlyContinue |
          Where-Object { $_.IPAddress } |
          Select-Object -ExpandProperty IPAddress -Unique
      )
      if ($addresses.Count -gt 0) {
        return $addresses
      }
    }
    Start-Sleep -Seconds 2
  }
  return @()
}

function Test-ReadyWithResolvedAddress {
  param(
    [Parameter(Mandatory)][string]$Origin,
    [Parameter(Mandatory)][string[]]$Addresses
  )

  $hostname = ([uri]$Origin).DnsSafeHost
  foreach ($address in $Addresses) {
    try {
      $responseBody = & curl.exe `
        --silent `
        --show-error `
        --fail `
        --noproxy '*' `
        --resolve "${hostname}:443:${address}" `
        --connect-timeout 10 `
        --max-time 20 `
        "$Origin/api/ready" 2>$null
      $curlExitCode = $LASTEXITCODE
    } catch {
      continue
    }
    if ($curlExitCode -ne 0) {
      continue
    }
    try {
      $response = $responseBody | ConvertFrom-Json
      if ($response.status -eq 'ready') {
        return $true
      }
    } catch {
      continue
    }
  }
  return $false
}

function Test-NormalPublicAccess {
  param([Parameter(Mandatory)][string]$Origin)

  try {
    $readyBody = & curl.exe `
      --silent `
      --show-error `
      --fail `
      --noproxy '*' `
      --connect-timeout 10 `
      --max-time 20 `
      "$Origin/api/ready" 2>$null
    $readyExitCode = $LASTEXITCODE
  } catch {
    return $false
  }
  if ($readyExitCode -ne 0) {
    return $false
  }
  try {
    $ready = $readyBody | ConvertFrom-Json
    if ($ready.status -ne 'ready') {
      return $false
    }
  } catch {
    return $false
  }

  try {
    & curl.exe `
      --silent `
      --show-error `
      --fail `
      --location `
      --noproxy '*' `
      --output NUL `
      --connect-timeout 10 `
      --max-time 20 `
      "$Origin/" 2>$null
    $panelExitCode = $LASTEXITCODE
  } catch {
    return $false
  }
  return $panelExitCode -eq 0
}

function Invoke-AppServicesRecreateForPublicOrigin {
  param(
    [Parameter(Mandatory)][string]$Origin,
    [Parameter(Mandatory)][string[]]$Compose
  )

  $names = @(
    'PILOT_ORIGIN',
    'PILOT_PUBLIC_APP_URL',
    'PILOT_COOKIE_SECURE',
    'PILOT_CSRF_ORIGIN_CHECK'
  )
  $previous = @{}
  foreach ($name in $names) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
  }

  try {
    $env:PILOT_ORIGIN = $Origin
    $env:PILOT_PUBLIC_APP_URL = $Origin
    $env:PILOT_COOKIE_SECURE = 'true'
    $env:PILOT_CSRF_ORIGIN_CHECK = 'true'
    & docker compose @Compose up `
      -d `
      --force-recreate `
      --wait `
      --wait-timeout 180 `
      api `
      worker
    if ($LASTEXITCODE -ne 0) {
      throw "Could not recreate API and worker for public origin $Origin."
    }
  } finally {
    foreach ($name in $names) {
      if ($null -eq $previous[$name]) {
        Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
      } else {
        Set-Item -LiteralPath "Env:$name" -Value $previous[$name]
      }
    }
  }
}

function Restore-AppServicesFromDotEnv {
  param([Parameter(Mandatory)][string[]]$Compose)

  & docker compose @Compose up `
    -d `
    --force-recreate `
    --wait `
    --wait-timeout 180 `
    api `
    worker
  if ($LASTEXITCODE -ne 0) {
    Write-Warning 'Could not restore API and worker environment from .env after Tunnel failure.'
  }
}

$envFile = Join-Path $projectRoot '.env'
if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
  throw '.env was not found. Configure it before starting the pilot.'
}
$configuration = Read-DotEnv -Path $envFile

$required = @(
  'UAZAPI_BASE_URL',
  'UAZAPI_TOKEN',
  'UAZAPI_INSTANCE_ID',
  'UAZAPI_WEBHOOK_SECRET'
)
foreach ($name in $required) {
  if (-not $configuration[$name]) {
    throw "$name must be configured in .env."
  }
}

$pilotPort = 8080
if ($configuration.PILOT_HTTP_PORT) {
  if (
    $configuration.PILOT_HTTP_PORT -notmatch '^\d+$' -or
    [int]$configuration.PILOT_HTTP_PORT -lt 1 -or
    [int]$configuration.PILOT_HTTP_PORT -gt 65535
  ) {
    throw 'PILOT_HTTP_PORT must be an integer from 1 through 65535.'
  }
  $pilotPort = [int]$configuration.PILOT_HTTP_PORT
}

foreach ($command in @('cloudflared', 'curl.exe', 'docker')) {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
    throw "$command was not found in PATH."
  }
}
if (-not (Get-Command Resolve-DnsName -ErrorAction SilentlyContinue)) {
  throw 'Resolve-DnsName is required to avoid negative DNS cache during Quick Tunnel startup.'
}

$runtimeDirectory = Join-Path $projectRoot '.runtime'
New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
$statePath = Join-Path $runtimeDirectory 'cloudflared-quick-state.json'
$pendingStatePath = Join-Path $runtimeDirectory 'cloudflared-quick-pending-state.json'
$previousState = $null
if (Test-Path -LiteralPath $statePath) {
  try {
    $previousState = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
  } catch {
    Write-Warning 'The previous PACEC Tunnel state file is invalid and will be replaced after success.'
  }
}
$previousPendingStates = @()
if (Test-Path -LiteralPath $pendingStatePath) {
  try {
    $previousPendingStates = @(
      Get-Content -LiteralPath $pendingStatePath -Raw | ConvertFrom-Json
    )
  } catch {
    Write-Warning 'The pending PACEC Tunnel state file is invalid and will be replaced after success.'
  }
}
$previousOwnedProcess = Get-OwnedTunnelProcess -State $previousState
$previousOwnedProcesses = @()
foreach ($candidateState in @($previousState) + @($previousPendingStates)) {
  $candidateProcess = Get-OwnedTunnelProcess -State $candidateState
  if (
    $candidateProcess -and
    -not ($previousOwnedProcesses | Where-Object {
        [int]$_.ProcessId -eq [int]$candidateProcess.ProcessId
      })
  ) {
    $previousOwnedProcesses += $candidateProcess
  }
}

$uazapiBaseUrl = $configuration.UAZAPI_BASE_URL.TrimEnd('/')
$uazapiHeaders = @{ token = $configuration.UAZAPI_TOKEN }
Write-Output '[Tunnel 1/7] Validating Uazapi credentials before changing anything...'
try {
  $previousWebhooks = @(
    Invoke-RestMethod `
      -Method Get `
      -Uri "$uazapiBaseUrl/webhook" `
      -Headers $uazapiHeaders `
      -TimeoutSec 20
  )
} catch {
  throw "Uazapi preflight failed; the current Tunnel was preserved: $($_.Exception.Message)"
}

Write-Output '[Tunnel 2/7] Starting and validating Docker, backup, migrations and all pilot services...'
$startArguments = @(
  '-NoProfile',
  '-ExecutionPolicy', 'Bypass',
  '-File', '.\scripts\start-pilot.ps1',
  '-SuppressTunnelNotice'
)
if ($SkipBackup) {
  $startArguments += '-SkipBackup'
}
if ($SkipBuild) {
  $startArguments += '-SkipBuild'
}
& powershell.exe @startArguments
if ($LASTEXITCODE -ne 0) {
  throw "Pilot startup failed with exit code $LASTEXITCODE. The previous Tunnel was preserved."
}

$compose = @(
  '--env-file', '.env',
  '-p', 'pacec-pilot',
  '-f', 'docker-compose.yml',
  '-f', 'docker-compose.pilot.yml',
  '--profile', 'full'
)
if ($configuration.OCR_PROVIDER -eq 'paddleocr') {
  $compose += @('--profile', 'ocr')
}

Write-Output '[Tunnel 3/7] Resolving Cloudflare authoritative DNS servers...'
$authoritativeDnsServers = @(Get-AuthoritativeDnsServers)
if ($authoritativeDnsServers.Count -eq 0) {
  throw 'Could not resolve authoritative DNS servers for trycloudflare.com. The previous Tunnel was preserved.'
}

$cloudflaredPath = (Get-Command cloudflared).Source
$activeProcess = $null
$activeOrigin = $null
$activePidFile = $null
$activeStdoutLog = $null
$activeStderrLog = $null
$lastTunnelError = $null

for ($tunnelAttempt = 1; $tunnelAttempt -le 3; $tunnelAttempt += 1) {
  $runId = [guid]::NewGuid().ToString('N')
  $pidFile = Join-Path $runtimeDirectory "cloudflared-quick-$runId.pid"
  $stdoutLog = Join-Path $runtimeDirectory "cloudflared-quick-$runId.out.log"
  $stderrLog = Join-Path $runtimeDirectory "cloudflared-quick-$runId.err.log"

  Write-Output "[Tunnel 4/7] Creating Quick Tunnel attempt $tunnelAttempt of 3..."
  $quickTunnel = Start-Process `
    -FilePath $cloudflaredPath `
    -ArgumentList @(
      'tunnel',
      '--url', "http://127.0.0.1:$pilotPort",
      '--no-autoupdate',
      "--pidfile=`"$pidFile`""
    ) `
    -WindowStyle Hidden `
    -RedirectStandardOutput $stdoutLog `
    -RedirectStandardError $stderrLog `
    -PassThru

  try {
    $publicOrigin = $null
    $connected = $false
    $connectionDeadline = (Get-Date).AddSeconds(75)
    while ((Get-Date) -lt $connectionDeadline) {
      if ($quickTunnel.HasExited) {
        throw "cloudflared exited with code $($quickTunnel.ExitCode)."
      }
      $logContent = @(
        if (Test-Path -LiteralPath $stdoutLog) {
          Get-Content -LiteralPath $stdoutLog -Raw -ErrorAction SilentlyContinue
        }
        if (Test-Path -LiteralPath $stderrLog) {
          Get-Content -LiteralPath $stderrLog -Raw -ErrorAction SilentlyContinue
        }
      ) -join "`n"
      $urlMatch = [regex]::Match(
        $logContent,
        'https://[a-z0-9-]+\.trycloudflare\.com',
        [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
      )
      if ($urlMatch.Success) {
        $publicOrigin = $urlMatch.Value.TrimEnd('/')
      }
      if (
        (Test-Path -LiteralPath $pidFile) -or
        $logContent -match 'Registered tunnel connection'
      ) {
        $connected = $true
      }
      if ($publicOrigin -and $connected) {
        break
      }
      Start-Sleep -Seconds 1
    }
    if (-not $publicOrigin) {
      throw 'cloudflared did not provide a Quick Tunnel URL.'
    }
    if (-not $connected) {
      throw 'cloudflared provided a URL but did not register the Tunnel connection.'
    }

    $publicHostname = ([uri]$publicOrigin).DnsSafeHost
    Write-Output '[Tunnel 5/7] Waiting for the new hostname on authoritative DNS (without poisoning local DNS cache)...'
    $publicAddresses = @(
      Wait-AuthoritativeDns `
        -Hostname $publicHostname `
        -DnsServers $authoritativeDnsServers `
        -TunnelProcess $quickTunnel `
        -TimeoutSeconds 180
    )
    if ($publicAddresses.Count -eq 0) {
      throw 'The Quick Tunnel hostname was not published by authoritative DNS within 180 seconds.'
    }

    if (-not (Test-ReadyWithResolvedAddress -Origin $publicOrigin -Addresses $publicAddresses)) {
      throw 'Cloudflare authoritative DNS is ready, but direct HTTPS readiness failed.'
    }

    Write-Output '[Tunnel 6/7] Applying the public origin to API CORS, cookies and generated links...'
    Invoke-AppServicesRecreateForPublicOrigin -Origin $publicOrigin -Compose $compose
    if (-not (Test-ReadyWithResolvedAddress -Origin $publicOrigin -Addresses $publicAddresses)) {
      throw 'Public readiness failed after applying the dynamic origin to the API.'
    }

    $normalAccessReady = $false
    for ($normalAttempt = 1; $normalAttempt -le 20; $normalAttempt += 1) {
      if ($quickTunnel.HasExited) {
        throw "cloudflared exited with code $($quickTunnel.ExitCode) while normal public access was being validated."
      }
      if (Test-NormalPublicAccess -Origin $publicOrigin) {
        $normalAccessReady = $true
        break
      }
      Start-Sleep -Seconds 3
    }
    if (-not $normalAccessReady) {
      throw 'Authoritative DNS and direct HTTPS work, but normal system DNS/browser access did not become ready.'
    }

    $activeProcess = $quickTunnel
    $activeOrigin = $publicOrigin
    $activePidFile = $pidFile
    $activeStdoutLog = $stdoutLog
    $activeStderrLog = $stderrLog
    break
  } catch {
    $lastTunnelError = $_.Exception.Message
    Write-Warning "Quick Tunnel attempt $tunnelAttempt failed: $lastTunnelError"
    if (-not $quickTunnel.HasExited) {
      Stop-Process -Id $quickTunnel.Id -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  }
}

if (-not $activeProcess) {
  if (
    $previousOwnedProcess -and
    $previousState.origin -match '^https://[a-z0-9-]+\.trycloudflare\.com/?$'
  ) {
    try {
      Invoke-AppServicesRecreateForPublicOrigin `
        -Origin ([string]$previousState.origin).TrimEnd('/') `
        -Compose $compose
    } catch {
      Write-Warning "Could not restore the previous public origin: $($_.Exception.Message)"
      Restore-AppServicesFromDotEnv -Compose $compose
    }
  } else {
    Restore-AppServicesFromDotEnv -Compose $compose
  }
  throw "All Quick Tunnel attempts failed. Last error: $lastTunnelError. Previous PACEC Tunnel, if any, was preserved."
}

$webhookUrl = '{0}/api/webhooks/whatsapp/uazapi/{1}/{2}' -f @(
  $activeOrigin,
  [uri]::EscapeDataString($configuration.UAZAPI_INSTANCE_ID),
  [uri]::EscapeDataString($configuration.UAZAPI_WEBHOOK_SECRET)
)
$payload = @{
  enabled = $true
  url = $webhookUrl
  events = @('messages', 'messages_update', 'connection')
  excludeMessages = @('wasSentByApi')
  addUrlEvents = $false
  addUrlTypesMessages = $false
} | ConvertTo-Json -Depth 4

Write-Output '[Tunnel 7/7] Updating and reading back the Uazapi webhook...'
$postSucceeded = $false
$lastUazapiError = $null
for ($postAttempt = 1; $postAttempt -le 4; $postAttempt += 1) {
  if ($activeProcess.HasExited) {
    $lastUazapiError = "cloudflared exited with code $($activeProcess.ExitCode) before the webhook update completed."
    break
  }
  try {
    $null = Invoke-RestMethod `
      -Method Post `
      -Uri "$uazapiBaseUrl/webhook" `
      -Headers $uazapiHeaders `
      -ContentType 'application/json' `
      -Body $payload `
      -TimeoutSec 20
    $postSucceeded = $true
    break
  } catch {
    $lastUazapiError = $_.Exception.Message
    Start-Sleep -Seconds 3
  }
}

$matchingWebhook = $null
for ($verifyAttempt = 1; $verifyAttempt -le 12; $verifyAttempt += 1) {
  if ($activeProcess.HasExited) {
    $lastUazapiError = "cloudflared exited with code $($activeProcess.ExitCode) before webhook verification completed."
    break
  }
  try {
    $configuredWebhooks = @(
      Invoke-RestMethod `
        -Method Get `
        -Uri "$uazapiBaseUrl/webhook" `
        -Headers $uazapiHeaders `
        -TimeoutSec 20
    )
    $matchingWebhook = $configuredWebhooks |
      Where-Object { $_.enabled -eq $true -and $_.url -eq $webhookUrl } |
      Select-Object -First 1
    if ($matchingWebhook) {
      break
    }
  } catch {
    $lastUazapiError = $_.Exception.Message
  }
  Start-Sleep -Seconds 3
}

if (-not $matchingWebhook -and -not $lastUazapiError) {
  $lastUazapiError = 'Uazapi did not return the expected enabled webhook.'
}

$finalPublicReady = $false
for ($finalReadyAttempt = 1; $finalReadyAttempt -le 3; $finalReadyAttempt += 1) {
  if ($activeProcess.HasExited) {
    break
  }
  if (Test-NormalPublicAccess -Origin $activeOrigin) {
    $finalPublicReady = $true
    break
  }
  Start-Sleep -Seconds 2
}

$state = [ordered]@{
  schemaVersion = 1
  project = 'pacec-pilot'
  kind = 'quick-tunnel'
  pid = $activeProcess.Id
  origin = $activeOrigin
  pidFile = $activePidFile
  stdoutLog = $activeStdoutLog
  stderrLog = $activeStderrLog
  startedAt = (Get-Date).ToUniversalTime().ToString('o')
  webhookVerified = [bool]$matchingWebhook
  publicVerified = $finalPublicReady
}
Set-Content `
  -LiteralPath (Join-Path $runtimeDirectory 'pilot-public-origin.txt') `
  -Value $activeOrigin `
  -Encoding ascii

if (-not $matchingWebhook -or -not $finalPublicReady) {
  $retainedPendingStates = @(
    foreach ($pendingState in $previousPendingStates) {
      if (Get-OwnedTunnelProcess -State $pendingState) {
        $pendingState
      }
    }
  )
  $pendingStates = @($retainedPendingStates) + @([pscustomobject]$state)
  $pendingStates |
    ConvertTo-Json -Depth 4 |
    Set-Content -LiteralPath $pendingStatePath -Encoding utf8

  if (-not $matchingWebhook) {
    $publicState = if ($finalPublicReady) { 'working' } else { 'not ready at the final check' }
    throw "The new public URL is $publicState and was kept for diagnosis, but Uazapi confirmation failed. Last error: $lastUazapiError. Inspect $pendingStatePath; previous PACEC Tunnels were preserved."
  }
  throw "Uazapi was updated, but final public readiness failed. The new and previous PACEC Tunnels were preserved for diagnosis. Inspect $pendingStatePath and run this command again."
}

$stateTemporaryPath = "$statePath.tmp"
$state | ConvertTo-Json | Set-Content -LiteralPath $stateTemporaryPath -Encoding utf8
Move-Item -LiteralPath $stateTemporaryPath -Destination $statePath -Force
Remove-Item -LiteralPath $pendingStatePath -Force -ErrorAction SilentlyContinue

foreach ($previousOwnedProcess in $previousOwnedProcesses) {
  if ([int]$previousOwnedProcess.ProcessId -ne [int]$activeProcess.Id) {
    Stop-Process -Id $previousOwnedProcess.ProcessId -ErrorAction SilentlyContinue
  }
}
foreach ($candidateState in @($previousState) + @($previousPendingStates)) {
  if ($candidateState.pidFile) {
    Remove-Item -LiteralPath ([string]$candidateState.pidFile) -Force -ErrorAction SilentlyContinue
  }
}

Write-Output ''
Write-Output 'PACEC pilot is publicly ready.'
Write-Output "Panel:   $activeOrigin"
Write-Output "Ready:   $activeOrigin/api/ready (HTTP 200 verified)"
Write-Output 'Webhook: updated and read back from Uazapi (secret omitted)'
Write-Output "Tunnel:  Quick Tunnel running (PID $($activeProcess.Id))"
Write-Warning 'Quick Tunnel has no uptime guarantee. Run this same command after Docker, Windows or cloudflared restarts.'

# Start-Process keeps a redirected-process handle attached to this PowerShell
# process. Dispose only the local handle so the validated cloudflared child can
# continue independently and this startup command can return to the operator.
$activeProcess.Dispose()
