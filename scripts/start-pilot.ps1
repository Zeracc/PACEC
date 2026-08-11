[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptRoot
Set-Location -LiteralPath $projectRoot

$envFile = Join-Path $projectRoot '.env'
if (-not (Test-Path -LiteralPath $envFile)) {
  throw '.env was not found. Configure it before starting the pilot.'
}

$pilotPort = 8080
$portLine = Get-Content -LiteralPath $envFile |
  Where-Object { $_ -match '^\s*PILOT_HTTP_PORT\s*=' } |
  Select-Object -First 1
if ($portLine) {
  $configuredPort = ($portLine -split '=', 2)[1].Trim().Trim('"').Trim("'")
  if ($configuredPort -match '^\d+$') {
    $pilotPort = [int]$configuredPort
  }
}

$compose = @(
  '--env-file', '.env',
  '-p', 'pacec-pilot',
  '-f', 'docker-compose.yml',
  '-f', 'docker-compose.pilot.yml',
  '--profile', 'full'
)

& docker compose @compose up -d
if ($LASTEXITCODE -ne 0) {
  throw "Could not start the pilot containers (exit code $LASTEXITCODE)."
}

$readyUrl = "http://127.0.0.1:$pilotPort/api/ready"
$ready = $false
for ($attempt = 1; $attempt -le 30; $attempt += 1) {
  try {
    $response = Invoke-RestMethod -Uri $readyUrl -TimeoutSec 3
    if ($response.status -eq 'ready') {
      $ready = $true
      break
    }
  } catch {
    # Dependencies can still be starting. The final failure prints container state.
  }
  Start-Sleep -Seconds 2
}

& docker compose @compose ps
if (-not $ready) {
  throw "Pilot containers started, but readiness failed at $readyUrl."
}

Write-Output ''
Write-Output 'PACEC pilot is ready.'
Write-Output "Panel:     http://localhost:$pilotPort"
Write-Output "Readiness: http://localhost:$pilotPort/api/ready"
