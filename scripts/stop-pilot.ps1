[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptRoot
Set-Location -LiteralPath $projectRoot

$runtimeDirectory = Join-Path $projectRoot '.runtime'
$statePath = Join-Path $runtimeDirectory 'cloudflared-quick-state.json'
$pendingStatePath = Join-Path $runtimeDirectory 'cloudflared-quick-pending-state.json'
$namedStatePath = Join-Path $runtimeDirectory 'cloudflared-named-state.json'
$publicOriginPath = Join-Path $runtimeDirectory 'pilot-public-origin.txt'

function Get-DotEnvValue {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][string]$Name
  )

  $value = $null
  foreach ($line in Get-Content -LiteralPath $Path) {
    if ($line -match "^\s*$([regex]::Escape($Name))\s*=(.*)$") {
      $value = $Matches[1].Trim().Trim('"').Trim("'")
    }
  }
  return $value
}

function Resolve-OwnedPidFile {
  param([Parameter(Mandatory)][string]$Path)

  $candidate = $Path
  if (-not [System.IO.Path]::IsPathRooted($candidate)) {
    $candidate = Join-Path $projectRoot $candidate
  }
  $resolved = [System.IO.Path]::GetFullPath($candidate)
  $runtimeRoot = [System.IO.Path]::GetFullPath($runtimeDirectory).TrimEnd(
    [System.IO.Path]::DirectorySeparatorChar,
    [System.IO.Path]::AltDirectorySeparatorChar
  ) + [System.IO.Path]::DirectorySeparatorChar
  if (-not $resolved.StartsWith($runtimeRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    return $null
  }
  if ([System.IO.Path]::GetFileName($resolved) -notmatch '^cloudflared-quick-[a-f0-9]{32}\.pid$') {
    return $null
  }
  return $resolved
}

function Stop-OwnedQuickTunnel {
  param(
    [Parameter(Mandatory)]$State,
    [Parameter(Mandatory)][int]$PilotPort
  )

  if (
    -not $State.pid -or
    -not $State.pidFile -or
    -not $State.origin -or
    $State.origin -notmatch '^https://[a-z0-9-]+\.trycloudflare\.com/?$'
  ) {
    return $false
  }
  if ($State.project -and $State.project -ne 'pacec-pilot') {
    return $false
  }
  if ($State.kind -and $State.kind -ne 'quick-tunnel') {
    return $false
  }

  $processId = [int]$State.pid
  $pidFile = Resolve-OwnedPidFile -Path ([string]$State.pidFile)
  if (-not $pidFile -or -not (Test-Path -LiteralPath $pidFile -PathType Leaf)) {
    return $false
  }
  $pidFileValue = (Get-Content -LiteralPath $pidFile -Raw).Trim()
  if ($pidFileValue -notmatch '^\d+$' -or [int]$pidFileValue -ne $processId) {
    return $false
  }

  $process = Get-CimInstance Win32_Process `
    -Filter "ProcessId = $processId" `
    -ErrorAction SilentlyContinue
  if (-not $process) {
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    return $false
  }

  $expectedOrigin = "http://127.0.0.1:$PilotPort"
  if (
    $process.Name -ine 'cloudflared.exe' -or
    $process.CommandLine -notmatch '(?i)\btunnel\b' -or
    $process.CommandLine -notmatch [regex]::Escape($expectedOrigin) -or
    $process.CommandLine -notmatch [regex]::Escape($pidFile)
  ) {
    return $false
  }

  Stop-Process -Id $processId -ErrorAction Stop
  Wait-Process -Id $processId -Timeout 15 -ErrorAction SilentlyContinue
  if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
    throw "PACEC Quick Tunnel PID $processId did not stop within 15 seconds."
  }
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Write-Output "PACEC Quick Tunnel stopped (PID $processId)."
  return $true
}

function Stop-OwnedNamedTunnel {
  param(
    [Parameter(Mandatory)]$State
  )

  if (
    -not $State -or
    $State.project -ne 'pacec-pilot' -or
    $State.kind -ne 'named-tunnel' -or
    -not $State.pid -or
    -not $State.pidFile -or
    -not $State.tokenFile
  ) {
    return $false
  }
  $pidFile = [System.IO.Path]::GetFullPath([string]$State.pidFile)
  $runtimeRoot = [System.IO.Path]::GetFullPath($runtimeDirectory).TrimEnd(
    [System.IO.Path]::DirectorySeparatorChar,
    [System.IO.Path]::AltDirectorySeparatorChar
  ) + [System.IO.Path]::DirectorySeparatorChar
  if (
    -not $pidFile.StartsWith($runtimeRoot, [System.StringComparison]::OrdinalIgnoreCase) -or
    [System.IO.Path]::GetFileName($pidFile) -notmatch '^cloudflared-named-[a-f0-9]{32}\.pid$' -or
    -not (Test-Path -LiteralPath $pidFile -PathType Leaf)
  ) {
    return $false
  }
  $pidFileValue = (Get-Content -LiteralPath $pidFile -Raw).Trim()
  if ($pidFileValue -notmatch '^\d+$' -or [int]$pidFileValue -ne [int]$State.pid) {
    return $false
  }
  $processId = [int]$State.pid
  $process = Get-CimInstance Win32_Process `
    -Filter "ProcessId = $processId" `
    -ErrorAction SilentlyContinue
  if (-not $process) {
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    return $false
  }
  if (
    $process.Name -ine 'cloudflared.exe' -or
    $process.CommandLine -notmatch '(?i)\btunnel\b' -or
    $process.CommandLine -notmatch '(?i)\brun\b' -or
    $process.CommandLine -notmatch [regex]::Escape($pidFile) -or
    $process.CommandLine -notmatch [regex]::Escape([string]$State.tokenFile)
  ) {
    return $false
  }
  Stop-Process -Id $processId -ErrorAction Stop
  Wait-Process -Id $processId -Timeout 15 -ErrorAction SilentlyContinue
  if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
    throw "PACEC named Tunnel PID $processId did not stop within 15 seconds."
  }
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Write-Output "PACEC named Tunnel stopped (PID $processId)."
  return $true
}

$envFile = Join-Path $projectRoot '.env'
$pilotPort = 8080
if (Test-Path -LiteralPath $envFile -PathType Leaf) {
  $configuredPort = Get-DotEnvValue -Path $envFile -Name 'PILOT_HTTP_PORT'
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
}

$tunnelStopped = $false
$foundState = $false
foreach ($tunnelStatePath in @($statePath, $pendingStatePath)) {
  if (-not (Test-Path -LiteralPath $tunnelStatePath -PathType Leaf)) {
    continue
  }
  $foundState = $true
  try {
    $states = @(Get-Content -LiteralPath $tunnelStatePath -Raw | ConvertFrom-Json)
    foreach ($state in $states) {
      $entries = @($state)
      if ($state.preservedTunnels) {
        $entries += @($state.preservedTunnels)
      }
      foreach ($entry in $entries) {
        if (Stop-OwnedQuickTunnel -State $entry -PilotPort $pilotPort) {
          $tunnelStopped = $true
        }
      }
    }
  } catch {
    throw "Could not safely stop the PACEC Quick Tunnel from ${tunnelStatePath}: $($_.Exception.Message)"
  }
  Remove-Item -LiteralPath $tunnelStatePath -Force
}
if (Test-Path -LiteralPath $namedStatePath -PathType Leaf) {
  $foundState = $true
  try {
    $namedState = Get-Content -LiteralPath $namedStatePath -Raw | ConvertFrom-Json
    if (Stop-OwnedNamedTunnel -State $namedState) {
      $tunnelStopped = $true
    }
  } catch {
    throw "Could not safely stop the PACEC named Tunnel: $($_.Exception.Message)"
  }
  Remove-Item -LiteralPath $namedStatePath -Force
}
if ($foundState) {
  Remove-Item -LiteralPath $publicOriginPath -Force -ErrorAction SilentlyContinue
} else {
  Write-Output 'No PACEC Quick Tunnel state files were found; no cloudflared process was touched.'
}

if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
  throw 'The PACEC Tunnel was handled, but .env was not found for Docker Compose stop.'
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'The PACEC Tunnel was handled, but docker was not found in PATH.'
}

$compose = @(
  '--env-file', '.env',
  '-p', 'pacec-pilot',
  '-f', 'docker-compose.yml',
  '-f', 'docker-compose.pilot.yml',
  '--profile', 'full',
  '--profile', 'ocr'
)
& docker compose @compose stop --timeout 30
if ($LASTEXITCODE -ne 0) {
  throw "Could not stop the pacec-pilot containers (exit code $LASTEXITCODE)."
}

Write-Output 'PACEC pilot containers stopped without removing containers, volumes or backups.'
if (-not $tunnelStopped) {
  Write-Output 'No authenticated running PACEC Quick Tunnel process required termination.'
}
