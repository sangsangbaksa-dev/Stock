# Portable fixture: test the real XML/CIM-to-JSON adapter without using Task Scheduler.
$ErrorActionPreference = 'Stop'
$scriptPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../scripts/krx-observe-doctor.ps1'))
$tokens = $null
$errors = $null
$common = Join-Path ([IO.Path]::GetDirectoryName($scriptPath)) 'krx-windows-doctor-common.ps1'
$asts = @()
foreach ($source in @($scriptPath, $common)) {
    $asts += [Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw 'The observation scheduler script has syntax errors.' }
}
foreach ($name in @('Convert-KrxTaskTime', 'Convert-KrxDoctorPrincipal', 'Get-KrxTaskDoctorSnapshot')) {
    $definition = $asts | ForEach-Object { $_.Find({ param($item)
        $item -is [Management.Automation.Language.FunctionDefinitionAst] -and $item.Name -eq $name
    }, $false) } | Where-Object { $_ } | Select-Object -First 1
    if (-not $definition) { throw ('Scheduler bridge function not found: ' + $name) }
    . ([scriptblock]::Create($definition.Extent.Text))
}
$taskName = 'MarketDesk-KRX-Observe'
$taskPath = '\'
$sid = 'S-1-5-21-100-200-300-1001'
$syntheticUser = 'FixtureWaldo'
$identity = @{Name = [Environment]::MachineName + '\' + $syntheticUser; User = $sid}
$testMode = 'missing'
function Get-LocalUser {
    [CmdletBinding()] param($SID)
    if ($SID -ne 'S-1-5-21-100-200-300-1001') { throw 'Readback queried a SID recovered from the task rather than the current token.' }
    @{Name = $syntheticUser; SID = @{Value = $SID}; Enabled = $true}
}
function Get-ScheduledTask {
    [CmdletBinding()] param()
    if ($testMode -eq 'missing') { return }
    $principal = if ($testMode -eq 'contradictory') { 'REMOTE\unknown' } else { $syntheticUser }
    @{TaskName = $taskName; TaskPath = $taskPath; State = 'Disabled';
        Principal = @{UserId = $principal; LogonType = 'Interactive'; RunLevel = 'Limited'}}
}
function Get-ScheduledTaskInfo {
    [CmdletBinding()] param($TaskName, $TaskPath)
    @{LastRunTime = [DateTime]::MinValue; NextRunTime = [DateTime]::MinValue; NumberOfMissedRuns = 0; LastTaskResult = 267011}
}
function Export-ScheduledTask {
    [CmdletBinding()] param($TaskName, $TaskPath)
    '<Task xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Principals><Principal id="Operator">' +
        '<UserId>' + $sid + '</UserId><LogonType>InteractiveToken</LogonType></Principal></Principals>' +
        '<Triggers><TimeTrigger><StartBoundary>2026-12-07T00:32:00Z</StartBoundary><Enabled>true</Enabled>' +
        '<Repetition><Interval>PT30M</Interval></Repetition></TimeTrigger></Triggers><Settings><Enabled>false</Enabled></Settings>' +
        '<Actions Context="Operator"><Exec><Command>C:\node.exe</Command><WorkingDirectory>D:\Stock</WorkingDirectory>' +
        '<Arguments>scripts/krx-schedule.mjs</Arguments></Exec></Actions></Task>'
}
if ((Get-KrxTaskDoctorSnapshot).state -ne 'missing') { throw 'Missing task was not diagnosed.' }
$testMode = 'installed'
$projection = (Get-KrxTaskDoctorSnapshot | ConvertTo-Json -Depth 7 -Compress) | ConvertFrom-Json
if ($projection.state -ne 'installed' -or $projection.runtimeState -ne 'Disabled' -or
    $projection.definition.userSid -cne $sid -or $projection.definition.logonType -cne 'InteractiveToken' -or
    $projection.definition.runLevel -cne 'LeastPrivilege' -or -not $projection.definition.identitySources.xmlSid -or
    -not $projection.definition.identitySources.nativeLocal) {
    throw 'Scheduler bridge lost the trusted SID, source corroboration, or required principal settings.'
}
$testMode = 'contradictory'
$projection = (Get-KrxTaskDoctorSnapshot | ConvertTo-Json -Depth 7 -Compress) | ConvertFrom-Json
if ($projection.definition.userSid -or $projection.definition.identitySources.nativeLocal) {
    throw 'Scheduler bridge accepted a contradictory native identity.'
}
'Read-only scheduler bridge fixture passed.'
