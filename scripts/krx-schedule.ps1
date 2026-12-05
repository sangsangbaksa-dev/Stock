[CmdletBinding()]
param([ValidateSet('Plan','Install','Status','Doctor')][string]$Mode = 'Plan')

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows Task Scheduler is required.' }
$taskName = 'MarketDesk-KRX-Observe'
$taskPath = '\'
if ($Mode -eq 'Status') {
    $task = Get-ScheduledTask -TaskName $taskName -TaskPath $taskPath -ErrorAction Stop
    $task | Select-Object TaskName, TaskPath, State
    $task | Get-ScheduledTaskInfo | Select-Object LastRunTime, LastTaskResult, NextRunTime, NumberOfMissedRuns
    return
}
if ($Mode -eq 'Doctor') {
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $sid = $identity.User.Value
    . (Join-Path $PSScriptRoot 'krx-windows-doctor-common.ps1')
    . (Join-Path $PSScriptRoot 'krx-observe-doctor.ps1')
    $snapshot = Get-KrxTaskDoctorSnapshot | ConvertTo-Json -Depth 7 -Compress
    Invoke-KrxDoctor $node (Join-Path $PSScriptRoot 'krx-windows-doctor.mjs') $sid $snapshot
    return
}

$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$encoding = [Console]::OutputEncoding
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $lines = & $node (Join-Path $PSScriptRoot 'krx-windows-task.mjs') $sid
    if ($LASTEXITCODE -ne 0 -or -not $lines) { throw 'Could not generate a Task Scheduler definition.' }
} finally { [Console]::OutputEncoding = $encoding }
$definition = $lines -join "`n"
[xml]$checkedDefinition = $definition
if($Mode -eq 'Plan') { $definition; return }


$existing = Get-ScheduledTask -ErrorAction Stop | Where-Object {
    if ($_.TaskName -eq $taskName -and $_.TaskPath -eq $taskPath) { return $true }
    if ($_.State -eq 'Disabled') { return $false }
    $checkout = [string]$checkedDefinition.Task.Actions.Exec.WorkingDirectory
    foreach ($action in $_.Actions) {
        $working = ([string]$action.WorkingDirectory).Trim('"').TrimEnd([char[]]@([char]92,[char]47))
        if ($working -ieq $checkout.TrimEnd([char[]]@([char]92,[char]47)) -and
            [string]$action.Arguments -match 'krx-(?:auto|schedule|check)\.mjs|(?:kr:auto|kr:schedule|kr:check)\b') { return $true }
    }
    return $false
}
if($existing) { throw 'A Market Desk task already exists here. Review it before adding another schedule.' }
Register-ScheduledTask -TaskName $taskName -TaskPath $taskPath -Xml $definition -ErrorAction Stop | Out-Null
Get-ScheduledTask -TaskName $taskName -TaskPath $taskPath -ErrorAction Stop |
    Get-ScheduledTaskInfo | Select-Object LastRunTime, LastTaskResult, NextRunTime, NumberOfMissedRuns
