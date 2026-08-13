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

try {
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

  Invoke-Docker -DockerArguments @(
    'exec',
    $containerName,
    'pg_restore',
    '--list',
    $containerBackupPath
  ) | Out-Null

  Invoke-Docker -DockerArguments @(
    'cp',
    "${containerName}:$containerBackupPath",
    $hostBackupPath
  )
} catch {
  Remove-Item -LiteralPath $hostBackupPath -Force -ErrorAction SilentlyContinue
  throw
} finally {
  & docker exec $containerName rm -f $containerBackupPath | Out-Null
}

$backupFile = Get-Item -LiteralPath $hostBackupPath
if ($backupFile.Length -le 0) {
  throw "The pilot backup file is empty: $hostBackupPath"
}

$sha256 = [System.Security.Cryptography.SHA256]::Create()
$backupStream = [System.IO.File]::OpenRead($hostBackupPath)
try {
  $hashBytes = $sha256.ComputeHash($backupStream)
  $backupHash = ([System.BitConverter]::ToString($hashBytes)).Replace('-', '')
} finally {
  $backupStream.Dispose()
  $sha256.Dispose()
}
Write-Output "Pilot backup created: $hostBackupPath"
Write-Output "SHA256: $backupHash"
Write-Warning 'Copy this dump to an encrypted location outside this computer.'
