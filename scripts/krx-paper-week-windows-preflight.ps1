# Private, read-only bridge. Arguments never carry user-selected data paths.
$ErrorActionPreference = 'Stop'

function Write-KrxPaperProbePhase([string]$Phase) {
    if ($env:KRX_WINDOWS_PROBE_DIAGNOSTICS -ceq '1') {
        [Console]::Error.WriteLine('KRX-PROBE:' + $Phase)
        [Console]::Error.Flush()
    }
}

function Invoke-KrxPaperPathCheck([string]$Frame,
    [scriptblock]$GetRoots={param($Trace) Get-KrxPaperDirectLocalRoots -Trace $Trace},
    [scriptblock]$InspectEntry={param($Entry) Get-KrxPaperLocalEntryKind $Entry},
    [scriptblock]$Trace={param($Phase)}) {
    if (-not $frame -or $frame.Length -gt 21856 -or $frame -cnotmatch '^KRX1:([A-Za-z0-9+/]+={0,2})$') { throw 'bad-frame' }
    $payload = [Convert]::FromBase64String($Matches[1])
    if ($payload.Length -gt 16384 -or [Convert]::ToBase64String($payload) -cne $Matches[1]) { throw 'bad-frame' }
    $strict = [Text.UTF8Encoding]::new($false,$true)
    $request = $strict.GetString($payload) | ConvertFrom-Json
    if ($request.version -ne 1 -or $request.kind -cne 'krx-paper-path-check' -or
        @($request.paths).Count -lt 1 -or @($request.paths).Count -gt 24) { throw 'bad-request' }
    $base = ConvertTo-KrxPaperLocalPathSyntax ([string]$request.base) '' -Directory
    if (-not $base -or -not $base.absolute) { throw 'bad-base' }
    & $Trace 'request-validated'
    $drives = @(& $GetRoots $Trace)
    & $Trace 'path-check-start'
    $results = @()
    $seen = @{}
    foreach ($item in $request.paths) {
        if ($item.key -cnotmatch '^[a-z][a-z0-9-]{0,40}$' -or $seen.ContainsKey([string]$item.key) -or
            $item.role -cnotin @('file','directory') -or $item.allowMissing -isnot [bool] -or
            ($item.child -and ($item.child -cne 'kr' -or $item.role -cne 'directory'))) {
            throw 'bad-request'
        }
        $seen[[string]$item.key] = $true
        $asDirectory = $item.role -ceq 'directory'
        $syntax = ConvertTo-KrxPaperLocalPathSyntax ([string]$item.path) $base.path -Directory:$asDirectory
        if ($item.child -and $syntax) {
            $syntax = ConvertTo-KrxPaperLocalPathSyntax ($syntax.path.TrimEnd([char]92) + '\kr') $base.path -Directory
        }
        $state = Test-KrxPaperLocalPath $syntax $drives -Directory:$asDirectory -AllowMissing:$item.allowMissing -InspectEntry $InspectEntry
        $results += @{key=[string]$item.key;state=$state;path=if ($state -cin @('ready','missing','missing-allowed')) {
            [string]$syntax.path
        } else { $null }}
    }
    $response = @{version=1;kind='krx-paper-path-result';paths=$results} | ConvertTo-Json -Depth 5 -Compress
    & $Trace 'response-encoded'
    return ('KRX1:' + [Convert]::ToBase64String($strict.GetBytes($response)))
}

try {
    Write-KrxPaperProbePhase 'helper-entered'
    Write-KrxPaperProbePhase 'os-check-start'
    if ($env:OS -ne 'Windows_NT') { throw 'unsupported-platform' }
    Write-KrxPaperProbePhase 'os-confirmed'
    if ($env:KRX_WINDOWS_PROBE_DIAGNOSTICS -ceq '1' -and $env:KRX_WINDOWS_PROBE_SYSTEM_MODULES -ceq '1') {
        Write-KrxPaperProbePhase 'system-modules-fix-start'
        # Fix only the current diagnostic process's search roots *after*
        # startup. WinPS 5.1 can expand a parent-supplied PSModulePath.
        $fixedModules = [IO.Path]::Combine($env:SystemRoot, 'System32\WindowsPowerShell\v1.0\Modules')
        [Environment]::SetEnvironmentVariable('PSModulePath',$fixedModules,[EnvironmentVariableTarget]::Process)
        Write-KrxPaperProbePhase 'system-modules-fixed'
    }
    Write-KrxPaperProbePhase 'static-path-start'
    $localHelper = [IO.Path]::Combine($PSScriptRoot, 'krx-paper-week-windows-local.ps1')
    Write-KrxPaperProbePhase 'static-path-ready'
    Write-KrxPaperProbePhase 'static-import-start'
    . $localHelper
    Write-KrxPaperProbePhase 'static-import-done'
    # Before Add-Type can use compiler temp, check its existing ancestors on
    # the same Windows system drive (an ordinary installed Windows is assumed).
    Write-KrxPaperProbePhase 'temp-check-start'
    $system = ConvertTo-KrxPaperLocalPathSyntax $env:SystemRoot '' -Directory
    $temp = ConvertTo-KrxPaperLocalPathSyntax $env:TEMP '' -Directory
    if (-not $system -or -not $system.absolute -or -not $temp -or $temp.root -cne $system.root -or
        (Test-KrxPaperLocalPath $temp @($system.root) -Directory) -cne 'ready') {
        throw 'unsafe-compiler-temp'
    }
    Write-KrxPaperProbePhase 'temp-confirmed'
    Write-KrxPaperProbePhase 'stdin-wait'
    $frame = [Console]::In.ReadLine()
    if ($null -eq $frame) { Write-KrxPaperProbePhase 'stdin-eof' } else { Write-KrxPaperProbePhase 'stdin-received' }
    $result = Invoke-KrxPaperPathCheck $frame -Trace ${function:Write-KrxPaperProbePhase}
    [Console]::Out.WriteLine($result)
    [Console]::Out.Flush()
    Write-KrxPaperProbePhase 'response-written'
} catch {
    Write-KrxPaperProbePhase 'helper-refused'
    [Console]::Error.WriteLine('Windows paper local path preflight unavailable.')
    exit 1
}
