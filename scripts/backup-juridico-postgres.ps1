<#
.SYNOPSIS
  Creates and verifies a backup of the PACEC Jurídico database.

.DESCRIPTION
  Dumps the `pacec_juridico` database from the standalone `pacec-juridico-db`
  container (both the `public` and the `judicial` schemas) and proves the dump
  is restorable before reporting success.

  Verification restores the dump into a throwaway database inside the same
  container and compares the exact row count of every table against the source.
  A dump that only exists as a file is not a backup; guardrails.md section 9
  requires a verified one before any migration on a database with data.

  The throwaway database is always dropped, including on failure. The source
  database is never written to.

.PARAMETER OutputDirectory
  Where to place the dump. Defaults to `backups/` at the repository root, which
  is already in .gitignore.

.PARAMETER SkipRestoreTest
  Skips the restore verification. Only for a quick dump on a database without
  real data; never use it for the backup that precedes a migration.

.PARAMETER KeepDays
  Removes dumps older than this many days from the output directory, after the
  new backup is verified. The default, 0, keeps every dump: deleting a backup
  is destructive, so it only happens when asked for explicitly.

  This matters for a scheduled routine. Dumps hold the same personal data as
  the database, so an old copy keeps alive what retention already removed from
  it (see "Retenção de dados" in docs/juridico-runtime.md).

.EXAMPLE
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-juridico-postgres.ps1
#>
[CmdletBinding()]
param(
  [string]$OutputDirectory = '',
  [switch]$SkipRestoreTest,
  [ValidateRange(0, 3650)]
  [int]$KeepDays = 0
)

$ErrorActionPreference = 'Stop'

$containerName = 'pacec-juridico-db'
$databaseUser = 'juridico'
$databaseName = 'pacec_juridico'
# Never the live database. The name is also asserted before every destructive
# statement below.
$restoreTestDatabase = 'pacec_juridico_restore_test'

if ($restoreTestDatabase -eq $databaseName) {
  throw 'The restore test database must differ from the live database.'
}

if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
  $repositoryRoot = Split-Path -Parent $PSScriptRoot
  $OutputDirectory = Join-Path $repositoryRoot 'backups'
}

function Invoke-Docker {
  param([Parameter(Mandatory)][string[]]$DockerArguments)

  $output = & docker @DockerArguments
  if ($LASTEXITCODE -ne 0) {
    throw "Docker failed with exit code ${LASTEXITCODE}: docker $($DockerArguments -join ' ')"
  }
  return $output
}

# Runs SQL through stdin so nothing has to survive PowerShell, docker and shell
# quoting. -Database lets the caller target the throwaway copy.
function Invoke-Sql {
  param(
    [Parameter(Mandatory)][string]$Sql,
    [string]$Database = $databaseName,
    [switch]$AllowFailure
  )

  $result = $Sql | & docker exec -i $containerName psql `
    --username=$databaseUser `
    --dbname=$Database `
    --no-align --tuples-only --quiet `
    --set=ON_ERROR_STOP=1 `
    --file=-
  if ($LASTEXITCODE -ne 0 -and -not $AllowFailure) {
    throw "psql failed with exit code $LASTEXITCODE on database $Database."
  }
  return $result
}

# Exact row count for every base table in both schemas. query_to_xml runs the
# count per table without dynamic SQL on the client side; reltuples would only
# be an estimate and could hide a partial restore.
$rowCensusSql = @'
SELECT table_schema || '.' || table_name || '=' ||
  (xpath(
    '/row/cnt/text()',
    query_to_xml(
      format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name),
      false, true, ''
    )
  ))[1]::text
FROM information_schema.tables
WHERE table_schema IN ('public', 'judicial')
  AND table_type = 'BASE TABLE'
ORDER BY table_schema, table_name;
'@

$containerState = & docker inspect --format '{{.State.Running}}' $containerName 2>$null
if ($LASTEXITCODE -ne 0 -or $containerState -ne 'true') {
  throw "Container $containerName is not running. Start it with: docker start $containerName"
}

$resolvedOutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $resolvedOutputDirectory -Force | Out-Null

# Mesmo formato dos dumps já registrados nas entregas
# (pacec-juridico-20260916T140605Z.dump), para a pasta continuar ordenável.
$timestamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$backupName = "pacec-juridico-$timestamp.dump"
$containerBackupPath = "/tmp/$backupName"
$hostBackupPath = Join-Path $resolvedOutputDirectory $backupName

Write-Output "[1/5] Dumping $databaseName from $containerName..."
try {
  Invoke-Docker -DockerArguments @(
    'exec', $containerName,
    'pg_dump',
    "--username=$databaseUser",
    "--dbname=$databaseName",
    '--format=custom',
    '--no-owner',
    '--no-acl',
    "--file=$containerBackupPath"
  ) | Out-Null

  Write-Output '[2/5] Checking the dump table of contents...'
  Invoke-Docker -DockerArguments @(
    'exec', $containerName, 'pg_restore', '--list', $containerBackupPath
  ) | Out-Null

  if ($SkipRestoreTest) {
    Write-Warning '[3/5] Restore verification was explicitly skipped.'
  } else {
    Write-Output "[3/5] Restoring into $restoreTestDatabase and comparing row counts..."
    $sourceCensus = (Invoke-Sql -Sql $rowCensusSql) -join "`n"

    # Recreate the throwaway database from scratch so a leftover copy from an
    # interrupted run cannot make the comparison pass by accident.
    Invoke-Sql -Database 'postgres' -Sql @"
DROP DATABASE IF EXISTS "$restoreTestDatabase" WITH (FORCE);
CREATE DATABASE "$restoreTestDatabase";
"@ | Out-Null

    try {
      Invoke-Docker -DockerArguments @(
        'exec', $containerName,
        'pg_restore',
        "--username=$databaseUser",
        "--dbname=$restoreTestDatabase",
        '--exit-on-error',
        '--no-owner',
        '--no-acl',
        $containerBackupPath
      ) | Out-Null

      $restoredCensus = (Invoke-Sql -Sql $rowCensusSql -Database $restoreTestDatabase) -join "`n"

      if ([string]::IsNullOrWhiteSpace($sourceCensus)) {
        throw 'The source database reported no tables; refusing to call this backup verified.'
      }
      if ($sourceCensus -ne $restoredCensus) {
        $sourceLines = $sourceCensus -split "`n"
        $restoredLines = $restoredCensus -split "`n"
        $difference = Compare-Object -ReferenceObject $sourceLines -DifferenceObject $restoredLines
        Write-Output '--- Row count differences (<= source, => restored) ---'
        $difference | ForEach-Object { Write-Output "$($_.SideIndicator) $($_.InputObject)" }
        throw 'Restored copy does not match the source. This backup is NOT usable.'
      }

      $tableCount = ($sourceCensus -split "`n").Count
      Write-Output "      Verified: $tableCount tables matched exactly."
    } finally {
      # Always drop the copy, including when the restore failed halfway.
      Invoke-Sql -Database 'postgres' -AllowFailure -Sql @"
DROP DATABASE IF EXISTS "$restoreTestDatabase" WITH (FORCE);
"@ | Out-Null
    }
  }

  Write-Output '[4/5] Copying the dump out of the container...'
  Invoke-Docker -DockerArguments @(
    'cp', "${containerName}:$containerBackupPath", $hostBackupPath
  ) | Out-Null
} catch {
  Remove-Item -LiteralPath $hostBackupPath -Force -ErrorAction SilentlyContinue
  throw
} finally {
  & docker exec $containerName rm -f $containerBackupPath 2>$null | Out-Null
}

$backupFile = Get-Item -LiteralPath $hostBackupPath
if ($backupFile.Length -le 0) {
  Remove-Item -LiteralPath $hostBackupPath -Force -ErrorAction SilentlyContinue
  throw "The backup file is empty: $hostBackupPath"
}

Write-Output '[5/5] Hashing...'
$sha256 = [System.Security.Cryptography.SHA256]::Create()
$backupStream = [System.IO.File]::OpenRead($hostBackupPath)
try {
  $hashBytes = $sha256.ComputeHash($backupStream)
  $backupHash = ([System.BitConverter]::ToString($hashBytes)).Replace('-', '')
} finally {
  $backupStream.Dispose()
  $sha256.Dispose()
}

# Só depois de o backup novo estar verificado e no disco. Apagar antes deixaria
# a janela em que não existe cópia boa nenhuma.
if ($KeepDays -gt 0) {
  $cutoff = (Get-Date).AddDays(-$KeepDays)
  # O filtro de nome evita alcançar qualquer outro arquivo da pasta, incluindo
  # dumps do Contábil ou cópias guardadas à mão.
  $stale = Get-ChildItem -LiteralPath $resolvedOutputDirectory -File `
    -Filter 'pacec-juridico-*.dump' |
    Where-Object { $_.FullName -ne $hostBackupPath -and $_.LastWriteTime -lt $cutoff }
  foreach ($old in $stale) {
    Remove-Item -LiteralPath $old.FullName -Force
    Write-Output "Removed dump older than $KeepDays days: $($old.Name)"
  }
}

Write-Output ''
Write-Output "Backup created: $hostBackupPath"
Write-Output "Size: $([math]::Round($backupFile.Length / 1MB, 2)) MB"
Write-Output "SHA256: $backupHash"
if ($SkipRestoreTest) {
  Write-Warning 'This dump was NOT restore-tested. Do not rely on it before a migration.'
}
Write-Warning 'This dump holds client personal data in the clear. Copy it to an encrypted location outside this computer and remove old copies according to the retention policy in docs/juridico-runtime.md.'
