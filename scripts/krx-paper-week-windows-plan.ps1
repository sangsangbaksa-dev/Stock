[CmdletBinding()]
param(
    [ValidateSet('Plan','Install','Status','Doctor')][string]$Mode = 'Plan',
    [string]$Manifest
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'A Windows PowerShell session is required.' }
$taskName = 'MarketDesk-KRX-Paper-5'
$taskPath = '\'
$checkout = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))

function Get-PaperWeekTaskStatus {
    $task = Get-ScheduledTask -TaskName $taskName -TaskPath $taskPath -ErrorAction Stop
    $info = Get-ScheduledTaskInfo -TaskName $taskName -TaskPath $taskPath -ErrorAction Stop
    [PSCustomObject]@{
        TaskName = $taskName
        State = [string]$task.State
        Enabled = [string]$task.State -ne 'Disabled'
        LastRunTime = $info.LastRunTime
        LastTaskResult = $info.LastTaskResult
        NextRunTime = $info.NextRunTime
        NumberOfMissedRuns = $info.NumberOfMissedRuns
        PaperEvaluationProven = $false
    }
}

function Get-PaperWeekDoctorSnapshot($CurrentIdentity) {
    $currentSid = [string]$CurrentIdentity.User.Value
    if (-not $currentSid) { return @{ state = 'unavailable' } }
    try {
        $same = @(Get-ScheduledTask -ErrorAction Stop | Where-Object {
            $_.TaskName -eq $taskName -and $_.TaskPath -eq $taskPath
        })
        if ($same.Count -eq 0) { return @{ state = 'missing' } }
        if ($same.Count -ne 1) { return @{ state = 'unavailable' } }
        [xml]$xml = Export-ScheduledTask -TaskName $taskName -TaskPath $taskPath -ErrorAction Stop
        $definition = $xml.Task
        $actions = @($definition.Actions.ChildNodes | Where-Object NodeType -EQ 'Element')
        $principals = @($definition.Principals.ChildNodes | Where-Object NodeType -EQ 'Element')
        $triggers = @($definition.Triggers.ChildNodes | Where-Object NodeType -EQ 'Element' | Select-Object -First 8 |
            ForEach-Object {
                @{
                    id = $_.GetAttribute('id'); type = $_.LocalName
                    enabled = [string]$_.Enabled
                    startAt = [string]$_.StartBoundary
                    endAt = [string]$_.EndBoundary
                    repetition = [bool]$_.Repetition
                    interval = [string]$_.Repetition.Interval
                    duration = [string]$_.Repetition.Duration
                    stopAtDurationEnd = [string]$_.Repetition.StopAtDurationEnd
                }
            })
        $action = $definition.Actions.Exec
        $principal = $definition.Principals.Principal
        $normalizedPrincipal = Convert-KrxDoctorPrincipal $principal $same[0].Principal $currentSid $CurrentIdentity
        $settings = $definition.Settings
        return @{
            state = 'installed'
            runtimeState = [string]$same[0].State
            definition = @{
                uri = [string]$definition.RegistrationInfo.URI
                actionCount = $actions.Count
                actionType = if ($actions.Count -eq 1) { [string]$actions[0].LocalName } else { '' }
                actionContext = [string]$definition.Actions.Context
                node = [string]$action.Command
                workingDirectory = [string]$action.WorkingDirectory
                arguments = [string]$action.Arguments
                principalCount = $principals.Count
                principalId = [string]$principal.id
                principalSid = [string]$normalizedPrincipal.userSid
                logonType = [string]$normalizedPrincipal.logonType
                runLevel = [string]$normalizedPrincipal.runLevel
                triggers = $triggers
                settings = @{
                    multipleInstances = [string]$settings.MultipleInstancesPolicy
                    onDemand = [string]$settings.AllowStartOnDemand
                    disallowBatteryStart = [string]$settings.DisallowStartIfOnBatteries
                    stopOnBattery = [string]$settings.StopIfGoingOnBatteries
                    catchUp = [string]$settings.StartWhenAvailable
                    wake = [string]$settings.WakeToRun
                    runOnlyWhenIdle = [string]$settings.RunOnlyIfIdle
                    runOnlyWithNetwork = [string]$settings.RunOnlyIfNetworkAvailable
                    restartOnFailure = [bool]($settings.RestartOnFailure -and ([string]$settings.RestartOnFailure.Count) -ne '0')
                    maxRuntime = [string]$settings.ExecutionTimeLimit
                }
            }
        }
    } catch { return @{ state = 'unavailable' } }
}

function Test-PaperWeekRegistration($Envelope, [string]$ManifestPath, [string]$ExpectedNode,
    [string]$ExpectedSid, [string]$ExpectedCheckout, [string]$ExpectedName) {
    # Prefix avoids PowerShell's automatic JSON ISO-date conversion, which
    # otherwise loses the exact text (and fractional seconds) in some versions.
    $expiryToken = [string]$Envelope.expiryToken
    $manifestHash = [string]$Envelope.manifestSha256
    if ($Envelope.version -ne 1 -or $Envelope.kind -cne 'krx-paper-week-registration' -or
        $Envelope.taskName -cne $ExpectedName -or $manifestHash.Length -ne 64 -or $manifestHash -cnotmatch '^[a-f0-9]{64}$' -or
        $expiryToken -cnotmatch '^utc@\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$') { return $false }
    try {
        [xml]$xml = [string]$Envelope.xml
        $definition = $xml.Task
        $settings = $definition.Settings
        $actions = @($definition.Actions.ChildNodes | Where-Object NodeType -EQ 'Element')
        $principals = @($definition.Principals.ChildNodes | Where-Object NodeType -EQ 'Element')
        $triggers = @($definition.Triggers.ChildNodes | Where-Object NodeType -EQ 'Element')
        $expiresAt = $expiryToken.Substring(4)
        $deadline = [DateTimeOffset]::Parse($expiresAt, [Globalization.CultureInfo]::InvariantCulture)
        $current = [DateTimeOffset]::UtcNow
        if ($deadline -le $current -or $deadline -gt $current.AddDays(29) -or $actions.Count -ne 1 -or
            $actions[0].LocalName -cne 'Exec' -or $principals.Count -ne 1 -or $triggers.Count -lt 1 -or $triggers.Count -gt 7) { return $false }
        $exec = $actions[0]
        $principal = $principals[0]
        $arguments = 'scripts/krx-paper-week.mjs "' + $ManifestPath + '" --manifest-sha256=' + $manifestHash
        if ([string]$definition.RegistrationInfo.URI -cne ('\' + $ExpectedName) -or
            [string]$exec.Command -ine $ExpectedNode -or [string]$exec.WorkingDirectory -ine $ExpectedCheckout -or
            [string]$exec.Arguments -cne $arguments -or [string]$principal.UserId -cne $ExpectedSid -or
            [string]$principal.LogonType -cne 'InteractiveToken' -or [string]$principal.RunLevel -cne 'LeastPrivilege' -or
            [string]$settings.Enabled -cne 'false' -or [string]$settings.AllowStartOnDemand -cne 'false' -or
            [string]$settings.WakeToRun -cne 'false' -or [string]$settings.StartWhenAvailable -cne 'false' -or
            [string]$settings.MultipleInstancesPolicy -cne 'IgnoreNew' -or [string]$settings.ExecutionTimeLimit -cne 'PT4M') { return $false }
        $terminalCount = 0
        $reconcileStart = [DateTimeOffset]::FromUnixTimeSeconds([long][Math]::Ceiling($deadline.ToUnixTimeMilliseconds()/1000))
        foreach ($trigger in $triggers) {
            if ($trigger.LocalName -cne 'TimeTrigger' -or
                [string]$trigger.StartBoundary -cnotmatch '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$' -or
                [string]$trigger.Enabled -cne 'true') { return $false }
            $at = [DateTimeOffset]::Parse([string]$trigger.StartBoundary, [Globalization.CultureInfo]::InvariantCulture)
            $triggerId = $trigger.GetAttribute('id')
            if ($at -lt $current.AddSeconds(-5)) { return $false }
            if ($triggerId -ceq 'PaperExpiryReconcile') {
                $terminalCount++
                $end = [DateTimeOffset]::Parse([string]$trigger.EndBoundary, [Globalization.CultureInfo]::InvariantCulture)
                if ($at -ne $reconcileStart -or $end -ne $reconcileStart.AddMinutes(4) -or $trigger.Repetition) { return $false }
            } elseif ($triggerId -or [string]$trigger.EndBoundary -cne $expiresAt -or $at -ge $deadline) { return $false }
            elseif ($trigger.Repetition -and ([string]$trigger.Repetition.Interval -cne 'PT30M' -or
                [string]$trigger.Repetition.Duration -cnotmatch '^PT(?:31|61|91|121|151|181)M$' -or
                [string]$trigger.Repetition.StopAtDurationEnd -cne 'false')) { return $false }
        }
        return $terminalCount -eq 1
    } catch { return $false }
}

if ($Mode -eq 'Status') { Get-PaperWeekTaskStatus; return }
if (-not $Manifest) { $Manifest = Join-Path $checkout '.market-desk\kr\paper-week-plan.json' }
. (Join-Path $PSScriptRoot 'krx-paper-week-windows-local.ps1')
$location = Get-Location
$base = if ($location.Provider.Name -eq 'FileSystem') { [string]$location.ProviderPath } else { '' }
$manifestSyntax = ConvertTo-KrxPaperLocalPathSyntax $Manifest $base
$manifestPath = if ($manifestSyntax) { [string]$manifestSyntax.path } else { '' }
$drives = @(Get-KrxPaperDirectLocalRoots)
$checkoutSyntax = ConvertTo-KrxPaperLocalPathSyntax $checkout '' -Directory
if ((Test-KrxPaperLocalPath $checkoutSyntax $drives -Directory) -cne 'ready') {
    throw 'Use a Stock checkout on a verified local Windows volume, with no links in its path.'
}
$manifestAccess = Test-KrxPaperLocalPath $manifestSyntax $drives
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$sid = $identity.User.Value
if ($Mode -eq 'Doctor') {
    . (Join-Path $PSScriptRoot 'krx-windows-doctor-common.ps1')
    $dataRoot = if ($env:MARKET_DESK_DIR) { $env:MARKET_DESK_DIR } else { '.market-desk' }
    $storageSyntax = ConvertTo-KrxPaperLocalPathSyntax $dataRoot $checkout -Directory
    $storagePath = ''
    if ($storageSyntax) {
        $storageSyntax = ConvertTo-KrxPaperLocalPathSyntax ($storageSyntax.path.TrimEnd([char]92) + '\kr') $checkout -Directory
        $storageAccess = Test-KrxPaperLocalPath $storageSyntax $drives -Directory -AllowMissing
        if ($storageAccess -in @('ready','missing-allowed')) { $storagePath = $storageSyntax.path }
    }
    $request = @{ manifestPath = $manifestPath; manifestAccess = $manifestAccess; storagePath = $storagePath
        localDrives = $drives; snapshot = Get-PaperWeekDoctorSnapshot $identity } | ConvertTo-Json -Depth 8 -Compress
    Invoke-KrxDoctor $node (Join-Path $PSScriptRoot 'krx-paper-week-windows-doctor.mjs') $sid $request
    return
}
if ($manifestAccess -cne 'ready' -or $manifestPath -inotmatch '\.json$') {
    throw 'Use a plain JSON manifest on a verified local Windows volume, with no links in its path.'
}
$encoding = [Console]::OutputEncoding
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $planner = Join-Path $PSScriptRoot 'krx-paper-week-windows-plan.mjs'
    if ($Mode -eq 'Plan') {
        & $node $planner $sid $manifestPath
        if ($LASTEXITCODE -ne 0) { throw 'Could not create the disabled Windows paper week plan.' }
        return
    }
    $lines = & $node $planner $sid $manifestPath '--registration-envelope'
    if ($LASTEXITCODE -ne 0 -or -not $lines) { throw 'Could not create the disabled Windows paper week plan.' }
    $envelope = ($lines -join "`n") | ConvertFrom-Json
} finally { [Console]::OutputEncoding = $encoding }

$executor = Join-Path $checkout 'scripts\krx-paper-week.mjs'
$executorItem = Get-Item -LiteralPath $executor -ErrorAction Stop
if ($executorItem.PSIsContainer -or ($executorItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or
    -not (Test-PaperWeekRegistration $envelope $manifestPath $node $sid $checkout $taskName)) {
    throw 'The paper week task definition was not eligible for registration. Nothing was changed.'
}
$existing = @(Get-ScheduledTask -ErrorAction Stop | Where-Object {
    if ($_.TaskName -eq $taskName) { return $true }
    foreach ($action in $_.Actions) {
        $where = ([string]$action.WorkingDirectory).TrimEnd([char[]]@([char]92,[char]47))
        if ($where -ieq $checkout.TrimEnd([char[]]@([char]92,[char]47)) -and
            [string]$action.Arguments -match '(?:^|[\s"])scripts[\\/]krx-paper-week\.mjs(?:[\s"]|$)') { return $true }
    }
    return $false
})
if ($existing.Count -gt 0) { throw 'A paper week task already exists. It was not changed.' }
if ((Test-KrxPaperLocalPath $manifestSyntax $drives) -cne 'ready' -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $manifestPath).Hash -ine $envelope.manifestSha256) {
    throw 'The paper week manifest changed while preparing registration. Nothing was changed.'
}

# TASK_CREATE refuses an existing task even if it appears after the read-only
# duplicate check. Ignore registration triggers defensively; the XML is disabled.
$service = New-Object -ComObject 'Schedule.Service'
$service.Connect()
$folder = $service.GetFolder($taskPath)
$createOnly = 0x2 -bor 0x20
$interactiveToken = 3
try {
    $registered = $folder.RegisterTask($taskName, [string]$envelope.xml, $createOnly, $sid, $null, $interactiveToken, $null)
} catch {
    throw 'The disabled paper week task could not be registered. Existing tasks were not overwritten.'
}
if ($null -eq $registered) { throw 'Registration could not be confirmed. Check Status before retrying.' }
if ($registered.Enabled) {
    $registered.Enabled = $false
    throw 'Windows did not preserve the disabled definition. Check Status before continuing.'
}
Get-PaperWeekTaskStatus
