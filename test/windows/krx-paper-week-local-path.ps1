param([switch]$Native)
$ErrorActionPreference = 'Stop'
$checkout = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
. (Join-Path $checkout 'scripts/krx-paper-week-windows-local.ps1')

function Assert-Value($Actual,$Expected,[string]$Reason) {
    if ($Actual -cne $Expected) { throw $Reason }
}
function Mock-OrdinaryTree([string]$Path) {
    [void]$visited.Add($Path)
    if ($Path.EndsWith('.json')) { return 'file' }
    return 'directory'
}
$basePath='C:\Stock folder'
$map=@('C:\','D:\')
foreach ($bad in @('\\server\share\proof.json','\\?\C:\proof.json','D:proof.json','\proof.json',
    '..\proof.json','C:\bad\..\proof.json','C:\CON\proof.json','C:\file.json:stream',
    'C:\%USERNAME%\proof.json','C:\with-tail.\proof.json','C:\repeated\\proof.json')) {
    if (ConvertTo-KrxPaperLocalPathSyntax $bad $basePath) { throw 'Accepted ambiguous Windows path syntax.' }
}
$relative=ConvertTo-KrxPaperLocalPathSyntax 'plans/proof file.json' $basePath
Assert-Value $relative.path 'C:\Stock folder\plans\proof file.json' 'Relative path was not resolved against the supplied file-system location.'
$mapped=ConvertTo-KrxPaperLocalPathSyntax 'Z:\mapped\proof.json' $basePath
Assert-Value (Test-KrxPaperLocalPath $mapped $map -InspectEntry {throw 'Mapped path was touched.'}) 'unreadable' 'Unclassified drive was accepted.'
Assert-Value (Test-KrxPaperLocalPath $relative @() -InspectEntry {throw 'Unknown volume was touched.'}) 'unreadable' 'An unavailable OS proof was accepted.'
Assert-Value (Test-KrxPaperDirectVolumeTarget '\Device\HarddiskVolume3') $true 'Ordinary target did not match.'
foreach ($target in @('\??\C:\target','\Device\Mup\remote','\Device\HarddiskVolume3\alias','','not a mapping')) {
    Assert-Value (Test-KrxPaperDirectVolumeTarget $target) $false 'Unverified mapping was treated as a direct volume.'
}
$visited=[Collections.Generic.List[string]]::new()
Assert-Value (Test-KrxPaperLocalPath $relative $map -InspectEntry {param($Path) Mock-OrdinaryTree $Path}) 'ready' 'Ordinary file was refused.'
Assert-Value ($visited -join '|') 'C:\|C:\Stock folder|C:\Stock folder\plans|C:\Stock folder\plans\proof file.json' 'Not all ancestors were checked in order before the file.'
$visited.Clear()
Assert-Value (Test-KrxPaperLocalPath $relative $map -InspectEntry {
    param($Path)
    [void]$visited.Add($Path)
    if ($Path.EndsWith('plans')) { return 'unsafe' }
    return 'directory'
}) 'unreadable' 'Linked input parent was accepted.'
Assert-Value ($visited.Count) 3 'Inspection proceeded beyond the unsafe parent.'
$storage=ConvertTo-KrxPaperLocalPathSyntax 'D:\data\kr' $basePath -Directory
Assert-Value (Test-KrxPaperLocalPath $storage $map -Directory -AllowMissing -InspectEntry {
    param($Path)
    if ($Path.EndsWith('data')) { return 'missing' }
    return 'directory'
}) 'missing-allowed' 'Missing ordinary output subtree could not be inspected safely.'
if (-not $Native) {
    Write-Output 'Mocked Windows paper path boundary passed without filesystem operations.'
    return
}

# Only a normal file under this disposable Windows runner's local temp.
# Do not map disks, simulate links natively, or query/modify Scheduled Tasks.
$direct=@(Get-KrxPaperDirectLocalRoots)
$temp=ConvertTo-KrxPaperLocalPathSyntax $env:RUNNER_TEMP '' -Directory
Assert-Value (Test-KrxPaperLocalPath $temp $direct -Directory) 'ready' 'Current OS did not confirm the ordinary native fixture volume.'
$fixture=Join-Path $temp.path ('paper-path-fixture-'+[Guid]::NewGuid().ToString('N')+'.json')
try {
    $calendar=[ordered]@{}
    $day=[DateTime]::UtcNow.AddHours(9).Date.AddDays(10)
    while ($calendar.Count -lt 5) {
        if ($day.DayOfWeek -notin @('Saturday','Sunday')) { $calendar[$day.ToString('yyyy-MM-dd')]=@{open='09:00';close='15:30'} }
        $day=$day.AddDays(1)
    }
    @{
        version=1;kind='krx-paper-week-plan';weekId='native-path-only'
        expiresAt=$day.ToString('yyyy-MM-dd')+'T00:00:00.000Z';calendar=$calendar;evidenceDirectory='native-fixture'
    } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $fixture -Encoding Ascii
    $path=ConvertTo-KrxPaperLocalPathSyntax $fixture $temp.path
    Assert-Value (Test-KrxPaperLocalPath $path $direct) 'ready' 'Native manifest could not be checked.'
    [xml]$xml = (& (Join-Path $checkout 'scripts/krx-paper-week-windows-plan.ps1') -Mode Plan -Manifest $fixture) -join [Environment]::NewLine
    Assert-Value $xml.Task.Settings.Enabled 'false' 'Normal native Plan failed to return disabled XML.'
    Write-Output 'Ordinary unprivileged native path and disabled Plan confirmed.'
} finally {
    if (Test-Path -LiteralPath $fixture -PathType Leaf) { Remove-Item -LiteralPath $fixture }
}
