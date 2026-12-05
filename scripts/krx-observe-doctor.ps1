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
                userSid = [string]$principal.userSid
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
