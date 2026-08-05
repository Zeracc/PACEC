[CmdletBinding()]
param(
  [string]$OutputDirectory = ''
)

$ErrorActionPreference = 'Stop'
$containerName = 'pacec-pilot-postgres'

if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
  $repositoryRoot = Split-Path -Parent $PSScriptRoot
  $OutputDirectory = Join-Path $repositoryRoot 'backups'
}

function Invoke-Docker {
  param([Parameter(Mandatory)][string[]]$DockerArguments)

  & docker @DockerArguments
  if ($LASTEXITCODE -ne 0) {
    throw "Docker failed with exit code $LASTEXITCODE."
  }
}

$containerState = & docker inspect `
  --format '{{.State.Running}}' `
  $containerName 2>$null
if ($LASTEXITCODE -ne 0 -or $containerState -ne 'true') {
  throw "Container $containerName is not running."
}

$resolvedOutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $resolvedOutputDirectory -Force | Out-Null

$timestamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHHmmssZ')
$backupName = "pacec-pilot-$timestamp.dump"
$containerBackupPath = "/tmp/$backupName"
$hostBackupPath = Join-Path $resolvedOutputDirectory $backupName

Invoke-Docker -DockerArguments @(
  'exec',
  $containerName,
  'pg_dump',
  '--username=pacec_pilot',
  '--dbname=pacec_pilot',
  '--format=custom',
  '--no-owner',
  '--no-acl',
  "--file=$containerBackupPath"
)

try {
  Invoke-Docker -DockerArguments @(
    'cp',
    "${containerName}:$containerBackupPath",
    $hostBackupPath
  )
} finally {
  Invoke-Docker -DockerArguments @(
    'exec',
    $containerName,
    'rm',
    '-f',
    $containerBackupPath
  )
}

$backupFile = Get-Item -LiteralPath $hostBackupPath
if ($backupFile.Length -le 0) {
  throw "The pilot backup file is empty: $hostBackupPath"
}

$backupHash = Get-FileHash -LiteralPath $hostBackupPath -Algorithm SHA256
Write-Output "Pilot backup created: $hostBackupPath"
Write-Output "SHA256: $($backupHash.Hash)"
Write-Warning 'Copy this dump to an encrypted location outside this computer.'
