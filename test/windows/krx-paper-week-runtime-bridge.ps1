# Portable framing/metadata mock. Never calls a platform API or reads evidence.
$ErrorActionPreference = 'Stop'
$checkout=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
. (Join-Path $checkout 'scripts/krx-paper-week-windows-local.ps1')
$tokens=$null
$errors=$null
$source=Join-Path $checkout 'scripts/krx-paper-week-windows-preflight.ps1'
$ast=[Management.Automation.Language.Parser]::ParseFile($source,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'Private probe script did not parse.' }
$function=$ast.Find({param($item)
    $item -is [Management.Automation.Language.FunctionDefinitionAst] -and $item.Name -eq 'Invoke-KrxPaperPathCheck'
},$false)
. ([scriptblock]::Create($function.Extent.Text))
$payload=@{version=1;kind='krx-paper-path-check';base='C:\Stock root';paths=@(
    @{key='manifest';path='plans\fixture & data.json';role='file';allowMissing=$false},
    @{key='storage';path='D:\game data';role='directory';child='kr';allowMissing=$true},
    @{key='ambiguous';path='D:relative';role='directory';child='kr';allowMissing=$true},
    @{key='mapped';path='Z:\share\data';role='directory';allowMissing=$true}
)} | ConvertTo-Json -Compress -Depth 4
$frame='KRX1:'+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($payload))
$result=Invoke-KrxPaperPathCheck $frame -GetRoots {'C:\';'D:\'} -InspectEntry {
    param($entry)
    if ($entry.StartsWith('Z:') -or $entry.EndsWith('relative')) { throw 'Unverified path was touched.' }
    if ($entry.EndsWith('.json')) { return 'file' }
    if ($entry.EndsWith('kr')) { return 'missing' }
    return 'directory'
}
if (-not $result.StartsWith('KRX1:')) { throw 'Private result framing failed.' }
$answer=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($result.Substring(5))) | ConvertFrom-Json
if ($answer.kind -cne 'krx-paper-path-result' -or $answer.paths[0].state -cne 'ready' -or
    $answer.paths[1].state -cne 'missing-allowed' -or $answer.paths[1].path -cne 'D:\game data\kr' -or
    $answer.paths[2].state -cne 'unreadable' -or $answer.paths[3].state -cne 'unreadable') {
    throw 'Private path bridge did not preserve expected path and refusal outcomes.'
}
'Private Windows runtime framing and metadata bridge passed without real filesystem calls.'
