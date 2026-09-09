[CmdletBinding()]
param(
  [switch]$SkipBackup
)

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptRoot
Set-Location -LiteralPath $projectRoot

function Read-DotEnv {
  param([string]$Path)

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

function Invoke-Checked {
  param(
    [string]$Command,
    [string[]]$Arguments
  )

  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed with exit code ${LASTEXITCODE}: $Command"
  }
}

$envFile = Join-Path $projectRoot '.env'
if (-not (Test-Path -LiteralPath $envFile)) {
  throw '.env was not found in the project root.'
}

$configuration = Read-DotEnv -Path $envFile
$required = @(
  'UAZAPI_BASE_URL',
  'UAZAPI_INSTANCE_ID',
  'PILOT_UAZAPI_INSTANCE_ID',
  'UAZAPI_TOKEN',
  'PILOT_UAZAPI_TOKEN',
  'PILOT_WORKER_WHATSAPP_PROVIDER'
)
foreach ($name in $required) {
  if (-not $configuration[$name]) {
    throw "$name must be configured in .env."
  }
  Set-Item -LiteralPath "Env:$name" -Value $configuration[$name]
}

if ($configuration.UAZAPI_INSTANCE_ID -ne $configuration.PILOT_UAZAPI_INSTANCE_ID) {
  throw 'UAZAPI_INSTANCE_ID and PILOT_UAZAPI_INSTANCE_ID must match.'
}
if ($configuration.UAZAPI_TOKEN -ne $configuration.PILOT_UAZAPI_TOKEN) {
  throw 'UAZAPI_TOKEN and PILOT_UAZAPI_TOKEN must match.'
}
if ($configuration.PILOT_WORKER_WHATSAPP_PROVIDER -ne 'uazapi') {
  throw 'PILOT_WORKER_WHATSAPP_PROVIDER must be uazapi for real automation.'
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

if (-not $SkipBackup) {
  Invoke-Checked -Command 'powershell.exe' -Arguments @(
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', '.\scripts\backup-pilot-postgres.ps1'
  )
}

$migrationArguments = @('compose') + $compose + @(
  'run', '--rm',
  'api',
  'bun', 'run', 'db:deploy'
)
Invoke-Checked -Command 'docker' -Arguments $migrationArguments

$rotationArguments = @('compose') + $compose + @(
  'run', '--rm',
  '-e', 'ALLOW_PILOT_UAZAPI_ROTATION=true',
  'api',
  'bun', 'run', '--filter', '@pacec/database', 'pilot:rotate-uazapi'
)
Invoke-Checked -Command 'docker' -Arguments $rotationArguments

$recreateArguments = @('compose') + $compose + @(
  'up', '-d', '--force-recreate',
  '--wait', '--wait-timeout', '300',
  'api', 'worker'
)
Invoke-Checked -Command 'docker' -Arguments $recreateArguments

$ready = $false
for ($attempt = 1; $attempt -le 12; $attempt += 1) {
  Start-Sleep -Seconds 2
  & docker compose @compose exec -T api bun scripts/check-uazapi-status.ts
  if ($LASTEXITCODE -eq 0) {
    $ready = $true
    break
  }
}
if (-not $ready) {
  throw 'Uazapi did not become ready after credential rotation.'
}

$workerCheckArguments = @('compose') + $compose + @(
  'exec', '-T', 'worker',
  'bun', '-e',
  'if(process.env.WHATSAPP_PROVIDER!=="uazapi")process.exit(1);console.log(process.env.WHATSAPP_PROVIDER)'
)
Invoke-Checked -Command 'docker' -Arguments $workerCheckArguments

Write-Output 'Uazapi rotation completed: database synchronized, containers recreated, provider ready and worker using uazapi.'
