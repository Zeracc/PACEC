<#
.SYNOPSIS
  Registers (or removes) the daily scheduled backup of the PACEC Jurídico
  database on this machine.

.DESCRIPTION
  Creates a Windows Scheduled Task that runs
  `scripts/backup-juridico-postgres.ps1` every day, with the restore
  verification enabled. The task runs as the current user, so the Docker
  Desktop engine has to be running at that hour — a laptop that is off or a
  Docker that is down means no backup that day, and the task log is the only
  place that says so.

  This script changes the machine's task scheduler. It is deliberately a
  separate script, never called by the backup itself: scheduling is an
  operator decision.

  On a Linux VM, do not use this. Use cron or a systemd timer calling the same
  backup logic; the runbook has the equivalent line.

.PARAMETER At
  Time of day, 24h "HH:mm". Default 03:00. Pick an hour when the machine is
  on and nobody is mid-migration.

.PARAMETER KeepDays
  Passed through to the backup script: dumps older than this are removed after
  the new one is verified. Default 30. Use 0 to keep every dump, accepting the
  growth and the retention implications.

.PARAMETER TaskName
  Name of the scheduled task. Default "PACEC Juridico Backup".

.PARAMETER Remove
  Unregisters the task instead of creating it.

.EXAMPLE
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\schedule-juridico-backup.ps1

.EXAMPLE
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\schedule-juridico-backup.ps1 -Remove
#>
[CmdletBinding()]
param(
  [ValidatePattern('^([01]\d|2[0-3]):[0-5]\d$')]
  [string]$At = '03:00',
  [ValidateRange(0, 3650)]
  [int]$KeepDays = 30,
  [string]$TaskName = 'PACEC Juridico Backup',
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue

if ($Remove) {
  if (-not $existing) {
    Write-Output "Nothing to remove: no task named '$TaskName'."
    return
  }
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Output "Removed the scheduled task '$TaskName'."
  Write-Warning 'The database is no longer being backed up automatically.'
  return
}

$repositoryRoot = Split-Path -Parent $PSScriptRoot
$backupScript = Join-Path $PSScriptRoot 'backup-juridico-postgres.ps1'
if (-not (Test-Path -LiteralPath $backupScript)) {
  throw "Backup script not found: $backupScript"
}

# -KeepDays fica explícito no comando registrado, para quem abrir o Agendador
# de Tarefas ver o que será apagado sem precisar ler este script.
$arguments = @(
  '-NoProfile'
  '-ExecutionPolicy Bypass'
  '-NonInteractive'
  "-File `"$backupScript`""
  "-KeepDays $KeepDays"
) -join ' '

$action = New-ScheduledTaskAction `
  -Execute 'powershell.exe' `
  -Argument $arguments `
  -WorkingDirectory $repositoryRoot

$trigger = New-ScheduledTaskTrigger -Daily -At $At

# Sem StartWhenAvailable, um desligamento na hora marcada simplesmente pula o
# dia. Com ele, a tarefa roda assim que a máquina volta.
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -DontStopIfGoingOnBatteries `
  -AllowStartIfOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 2)

if ($existing) {
  Write-Warning "A task named '$TaskName' already exists and will be replaced."
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description 'Backup verificado do banco do PACEC Juridico (scripts/backup-juridico-postgres.ps1).' | Out-Null

Write-Output "Scheduled task '$TaskName' registered for $At, every day."
Write-Output "Dumps older than $KeepDays days will be removed after each verified backup."
Write-Output ''
Write-Output 'Run it once now to confirm it works end to end:'
Write-Output "  Start-ScheduledTask -TaskName '$TaskName'"
Write-Output "  Get-ScheduledTaskInfo -TaskName '$TaskName'"
Write-Warning 'The backup needs Docker running at that hour. A machine that is off does not back up, and nothing warns you.'
Write-Warning 'The dumps hold client personal data in the clear. Copy them to an encrypted location outside this computer.'
