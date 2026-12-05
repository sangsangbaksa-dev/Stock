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
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$sid = $identity.User.Value

function Convert-KrxTaskTime($Value) {
    if (-not $Value) { return $null }
    try {
        if ($Value -is [DateTime]) {
            return $Value.ToUniversalTime().ToString('o')
        }
        return ([DateTimeOffset]::Parse([string]$Value, [Globalization.CultureInfo]::InvariantCulture,
            [Globalization.DateTimeStyles]::AssumeLocal)).ToUniversalTime().ToString('o')
    } catch { return $null }
}

# Normalize only native scheduler representations of the exact current
# principal. Never resolve a name supplied by a registered task.
function Convert-KrxDoctorPrincipal($XmlPrincipal, $NativePrincipal, [string]$CurrentSid, $CurrentIdentity) {
    $xmlId = [string]$XmlPrincipal.UserId
    $nativeId = [string]$NativePrincipal.UserId
    $reported = @($xmlId, $nativeId) | Where-Object { $_ }
    $needOtherName = @($reported | Where-Object { $_ -ine $CurrentSid }).Count -gt 0
    $name = ''
    $localName = ''
    $machine = [Environment]::MachineName
    if ($needOtherName) {
        try { $name = [string]$CurrentIdentity.Name } catch { $name = '' }
        # Query the local accounts database by the trusted current token SID,
        # never by any run-as string exported from a task. This does not
        # validate short domain names or invoke domain name translation.
        try {
            $local = @(Get-LocalUser -SID $CurrentIdentity.User -ErrorAction Stop)
            if ($local.Count -eq 1 -and [string]$local[0].SID.Value -ieq $CurrentSid -and $local[0].Enabled -and
                [string]$local[0].Name -match '^[^\\/]+$') { $localName = [string]$local[0].Name }
        } catch { $localName = '' }
    }
    $qualified = $name -match '^[^\\]+\\[^\\]+$'
    $aliases = @()
    if ($localName -and $machine -and $name -ieq ($machine + '\' + $localName)) {
        $aliases = @($localName, ('.\' + $localName), ($machine + '\' + $localName))
    }
    $diagnostic = @{
        xmlPresent = [bool]$xmlId; nativePresent = [bool]$nativeId
        xmlSid = $xmlId -ieq $CurrentSid; nativeSid = $nativeId -ieq $CurrentSid
        xmlCurrent = [bool]($qualified -and ($xmlId -ieq $name))
        nativeCurrent = [bool]($qualified -and ($nativeId -ieq $name))
        xmlLocal = [bool]($xmlId -and $xmlId -iin $aliases)
        nativeLocal = [bool]($nativeId -and $nativeId -iin $aliases)
        localSidResolved = [bool]$aliases.Count
    }
    $matchingUser = ($diagnostic.xmlPresent -or $diagnostic.nativePresent) -and
        (-not $diagnostic.xmlPresent -or $diagnostic.xmlSid -or $diagnostic.xmlCurrent -or $diagnostic.xmlLocal) -and
        (-not $diagnostic.nativePresent -or $diagnostic.nativeSid -or $diagnostic.nativeCurrent -or $diagnostic.nativeLocal)
    $xmlLogon = [string]$XmlPrincipal.LogonType
    $nativeLogon = [string]$NativePrincipal.LogonType
    $xmlLevel = [string]$XmlPrincipal.RunLevel
    $nativeLevel = [string]$NativePrincipal.RunLevel
    $interactive = (($xmlLogon -ceq 'InteractiveToken') -or (-not $xmlLogon -and $nativeLogon)) -and
        (-not $nativeLogon -or $nativeLogon -cin @('Interactive', 'InteractiveToken', '3'))
    $limited = (($xmlLevel -ceq 'LeastPrivilege') -or (-not $xmlLevel -and $nativeLevel)) -and
        (-not $nativeLevel -or $nativeLevel -cin @('Limited', 'LeastPrivilege', '0'))
    @{
        userSid = if ($matchingUser) { $CurrentSid } else { '' }
        identitySources = $diagnostic
        logonType = if ($interactive) { 'InteractiveToken' } else { '' }
        runLevel = if ($limited) { 'LeastPrivilege' } else { '' }
    }
}

function Get-KrxTaskDoctorSnapshot {
    try {
        $same = @(Get-ScheduledTask -ErrorAction Stop | Where-Object {
            $_.TaskName -eq $taskName -and $_.TaskPath -eq $taskPath
        })
        if ($same.Count -eq 0) { return @{ state = 'missing' } }
        if ($same.Count -ne 1) { return @{ state = 'unavailable' } }
        $task = $same[0]
        [xml]$xml = Export-ScheduledTask -TaskName $taskName -TaskPath $taskPath -ErrorAction Stop
        $definition = $xml.Task
        $actions = @($definition.Actions.ChildNodes | Where-Object NodeType -EQ 'Element')
        $triggers = @($definition.Triggers.ChildNodes | Where-Object NodeType -EQ 'Element')
        $principals = @($definition.Principals.ChildNodes | Where-Object NodeType -EQ 'Element')
        $action = $definition.Actions.Exec
        $trigger = $definition.Triggers.TimeTrigger
        $principal = Convert-KrxDoctorPrincipal $definition.Principals.Principal $task.Principal $sid $identity
        $settings = $definition.Settings
        $info = Get-ScheduledTaskInfo -TaskName $taskName -TaskPath $taskPath -ErrorAction Stop
        return @{
            state = 'installed'; runtimeState = [string]$task.State
            definition = @{
                actionCount = $actions.Count
                nodePath = [string]$action.Command
                workingDirectory = [string]$action.WorkingDirectory
                arguments = [string]$action.Arguments
                principalCount = $principals.Count
                userSid = [string]$principal.UserId
                identitySources = $principal.identitySources
                logonType = [string]$principal.LogonType
                runLevel = [string]$principal.RunLevel
                triggerCount = $triggers.Count
                triggerType = if ($triggers.Count -eq 1) { [string]$triggers[0].LocalName } else { '' }
                startAt = Convert-KrxTaskTime $trigger.StartBoundary
                endAt = [string]$trigger.EndBoundary
                triggerEnabled = [string]$trigger.Enabled
                interval = [string]$trigger.Repetition.Interval
                repetitionDuration = [string]$trigger.Repetition.Duration
                stopAtDurationEnd = [string]$trigger.Repetition.StopAtDurationEnd
                enabled = [string]$settings.Enabled
                multipleInstances = [string]$settings.MultipleInstancesPolicy
                startWhenAvailable = [string]$settings.StartWhenAvailable
                wakeToRun = [string]$settings.WakeToRun
                disallowStartOnBattery = [string]$settings.DisallowStartIfOnBatteries
                stopOnBattery = [string]$settings.StopIfGoingOnBatteries
                runOnlyIfIdle = [string]$settings.RunOnlyIfIdle
                runOnlyIfNetworkAvailable = [string]$settings.RunOnlyIfNetworkAvailable
                executionTimeLimit = [string]$settings.ExecutionTimeLimit
            }
            details = @{
                lastRunAt = Convert-KrxTaskTime $info.LastRunTime
                nextRunAt = Convert-KrxTaskTime $info.NextRunTime
                missedRuns = $info.NumberOfMissedRuns
                lastResult = $info.LastTaskResult
            }
        }
    } catch { return @{ state = 'unavailable' } }
}

# Keep the snapshot off the command line. A single ASCII frame avoids Windows
# PowerShell console-codepage ambiguities; the child checks its exact UTF-8 JSON.
function Invoke-KrxDoctor([string]$Node, [string]$Script, [string]$Sid, [string]$Snapshot) {
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $bytes = $utf8.GetBytes($Snapshot)
    if ($bytes.Length -gt 16384 -or $Sid -cnotmatch '^S-1-[0-9-]{3,108}$') {
        throw 'The Windows scheduler preflight snapshot was not usable.'
    }
    $frame = 'KRX1:' + [Convert]::ToBase64String($bytes)
    $start = New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName = $Node
    $start.Arguments = '"' + $Script + '" ' + $Sid
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = $utf8
    $start.StandardErrorEncoding = $utf8
    $child = [Diagnostics.Process]::Start($start)
    try {
        $stdout = $child.StandardOutput.ReadToEndAsync()
        $stderr = $child.StandardError.ReadToEndAsync()
        $writer = $child.StandardInput
        $writer.WriteLine($frame)
        $writer.Flush()
        $writer.Close()
        if (-not $child.WaitForExit(15000)) {
            $child.Kill()
            throw 'Windows scheduler preflight timed out. No scheduled task was changed.'
        }
        $diagnostic = $stderr.GetAwaiter().GetResult().Trim()
        if ($child.ExitCode -ne 0) {
            if ($diagnostic -cmatch '^Market Desk Windows preflight failed: (runtime|snapshot-(empty|frame|oversize|json|transport)|task|local)\.$') {
                throw $diagnostic
            }
            throw 'Could not run the Market Desk scheduler preflight.'
        }
        $stdout.GetAwaiter().GetResult().Trim()
    } finally { $child.Dispose() }
}

if ($Mode -eq 'Doctor') {
    $snapshot = Get-KrxTaskDoctorSnapshot | ConvertTo-Json -Depth 7 -Compress
    Invoke-KrxDoctor $node (Join-Path $PSScriptRoot 'krx-windows-doctor.mjs') $sid $snapshot
    return
}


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
