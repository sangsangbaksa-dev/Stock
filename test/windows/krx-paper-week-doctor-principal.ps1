# Pure bridge regression: no real account lookup, scheduling operation, or evidence I/O.
$ErrorActionPreference = 'Stop'
$checkout = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
. (Join-Path $checkout 'scripts/krx-windows-doctor-common.ps1')
$tokens = $null
$errors = $null
$source = Join-Path $checkout 'scripts/krx-paper-week-windows-plan.ps1'
$ast = [Management.Automation.Language.Parser]::ParseFile($source,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'Paper task script has syntax errors.' }
$definition = $ast.Find({ param($item)
    $item -is [Management.Automation.Language.FunctionDefinitionAst] -and $item.Name -eq 'Get-PaperWeekDoctorSnapshot'
},$false)
if (-not $definition) { throw 'Paper snapshot bridge is missing.' }
. ([scriptblock]::Create($definition.Extent.Text))

$taskName = 'MarketDesk-KRX-Paper-5'
$taskPath = '\'
$fixtureSid = 'S-1-5-21-11-22-33-1001'
$fixtureName = 'FixturePaperOperator'
$currentToken = @{User=@{Value=$fixtureSid};Name=([Environment]::MachineName + '\' + $fixtureName)}
function Get-LocalUser {
    [CmdletBinding()] param($SID)
    if ($SID.Value -cne $fixtureSid) { throw 'Trusted current SID not supplied to the local-only lookup.' }
    @{SID=@{Value=$fixtureSid};Name=$fixtureName;Enabled=$true}
}
function Get-ScheduledTask {
    [CmdletBinding()] param()
    @{TaskName=$taskName;TaskPath=$taskPath;State='Disabled';
      Principal=@{UserId=$fixtureName;LogonType='Interactive';RunLevel='Limited'}}
}
function Export-ScheduledTask {
    [CmdletBinding()] param($TaskName,$TaskPath)
    '<Task xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Principals><Principal id="Operator">' +
      '<UserId>' + $fixtureSid + '</UserId></Principal></Principals><Settings><Enabled>false</Enabled></Settings>' +
      '<Actions Context="Operator"><Exec><Command>C:\node.exe</Command><WorkingDirectory>D:\Stock</WorkingDirectory>' +
      '<Arguments>paper fixture</Arguments></Exec></Actions></Task>'
}
$raw = Get-PaperWeekDoctorSnapshot $currentToken
$projection = ($raw | ConvertTo-Json -Depth 8 -Compress) | ConvertFrom-Json
if ($projection.state -ne 'installed' -or $projection.runtimeState -ne 'Disabled' -or
    $projection.definition.principalCount -ne 1 -or $projection.definition.principalSid -cne $fixtureSid -or
    $projection.definition.logonType -cne 'InteractiveToken' -or $projection.definition.runLevel -cne 'LeastPrivilege') {
    throw 'Paper bridge lost the exact current-token SID corroborated by native local alias.'
}
if ((Get-PaperWeekDoctorSnapshot $null).state -ne 'unavailable') {
    throw 'Paper bridge did not fail closed without current identity.'
}
'Paper snapshot current-token identity bridge passed with mocked readback.'
