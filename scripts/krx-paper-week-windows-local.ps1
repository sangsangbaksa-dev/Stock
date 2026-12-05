# This helper never reads data from a mapped or unclassified drive. Type alone
# is insufficient: SUBST can expose an alias that GetDriveType reports fixed.
function Test-KrxPaperDirectVolumeTarget([string]$Target) {
    return $Target -imatch '^\\Device\\HarddiskVolume[0-9]+$'
}

function Get-KrxPaperDirectLocalRoots([scriptblock]$Trace={param($Phase)}) {
    if ($env:OS -ne 'Windows_NT') { return }
    try {
        & $Trace 'compiler-start'
        if (-not ('MarketDesk.PaperLocalVolume' -as [type])) {
            Add-Type -ErrorAction Stop -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace MarketDesk {
  public static class PaperLocalVolume {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
    private static extern uint QueryDosDeviceW(string name, [Out, MarshalAs(UnmanagedType.LPArray, ArraySubType=UnmanagedType.U2, SizeParamIndex=2)] char[] buffer, uint length);
    public static string CurrentTarget(string letter) {
      var buffer = new char[32768];
      var count = QueryDosDeviceW(letter, buffer, (uint)buffer.Length);
      if (count == 0 || count > buffer.Length) return null;
      var stop = Array.IndexOf(buffer, '\0', 0, (int)count);
      return stop > 0 ? new string(buffer, 0, stop) : null;
    }
  }
}
'@
        }
        & $Trace 'compiler-ready'
        & $Trace 'drive-query-start'
        $eligible = @()
        foreach ($drive in [IO.DriveInfo]::GetDrives()) {
            if ($drive.Name -notmatch '^[a-z]:\\$' -or $drive.DriveType -notin @([IO.DriveType]::Fixed, [IO.DriveType]::Removable)) {
                continue
            }
            # Query only the object-manager mapping, never a file on the drive.
            $target = [MarketDesk.PaperLocalVolume]::CurrentTarget($drive.Name.Substring(0,2))
            if (Test-KrxPaperDirectVolumeTarget $target) { $eligible += $drive.Name.ToUpperInvariant() }
        }
        & $Trace 'drive-query-complete'
        $eligible
    } catch {
        # Constrained hosts can block Add-Type. Without authoritative mapping
        # evidence the caller receives no eligible roots.
        return
    }
}

function ConvertTo-KrxPaperLocalPathSyntax([string]$Text,[string]$Base,[switch]$Directory) {
    if (-not $Text -or $Text.Length -gt 2048) { return $null }
    $literal = $Text.Replace([char]47, [char]92)
    $absolute = $literal -match '^[a-z]:\\'
    if (-not $absolute -and $literal -match '^(?:[a-z]:|\\)') { return $null }
    if ($Directory -and $literal.Length -gt 3 -and $literal.EndsWith('\')) {
        $literal = $literal.Substring(0,$literal.Length-1)
    }
    $tail = if ($absolute) { $literal.Substring(3) } else { $literal }
    if (-not $tail -and (-not $Directory -or -not $absolute)) { return $null }
    if ($tail) {
        foreach ($part in ($tail -split '\\')) {
            if (-not $part -or $part -match '[\x00-\x1F\x7F:"<>|?*%]|[. ]$' -or
                $part -match '^(?:CON|PRN|AUX|NUL|COM[1-9\u00B9\u00B2\u00B3]|LPT[1-9\u00B9\u00B2\u00B3])(?:\.|$)') {
                return $null
            }
        }
    }
    if (-not $absolute) {
        $parent = ConvertTo-KrxPaperLocalPathSyntax $Base '' -Directory
        if (-not $parent -or -not $parent.absolute) { return $null }
        $literal = $parent.path.TrimEnd([char]92) + '\' + $literal
    }
    return @{path=$literal; root=$literal.Substring(0,3).ToUpperInvariant(); absolute=$absolute}
}

function Get-KrxPaperLocalEntryKind([string]$Path) {
    try {
        $bits = [IO.File]::GetAttributes($Path)
        $blocked = [IO.FileAttributes]::ReparsePoint -bor [IO.FileAttributes]::Offline -bor [IO.FileAttributes]::Device
        if (($bits -band $blocked) -ne 0) { return 'unsafe' }
        if (($bits -band [IO.FileAttributes]::Directory) -ne 0) { return 'directory' }
        return 'file'
    } catch {
        $reason = $_.Exception
        while ($reason.InnerException) { $reason = $reason.InnerException }
        if ($reason -is [IO.FileNotFoundException] -or $reason -is [IO.DirectoryNotFoundException]) { return 'missing' }
        return 'unsafe'
    }
}

function Test-KrxPaperLocalPath($Syntax,[string[]]$DirectRoots,[switch]$Directory,[switch]$AllowMissing,
    [scriptblock]$InspectEntry={param($Path) Get-KrxPaperLocalEntryKind $Path}) {
    if (-not $Syntax -or $Syntax.root -cnotin $DirectRoots) { return 'unreadable' }
    $path = [string]$Syntax.path
    $parts = @($path.Substring(3) -split '\\' | Where-Object { $_ })
    $prefix = $path.Substring(0,3)
    if ((& $InspectEntry $prefix) -cne 'directory') { return 'unreadable' }
    for ($i=0;$i -lt $parts.Count;$i++) {
        $prefix = $prefix.TrimEnd([char]92) + '\' + $parts[$i]
        $kind = & $InspectEntry $prefix
        if ($kind -ceq 'missing') { return $(if ($Directory -and $AllowMissing) { 'missing-allowed' } else { 'missing' }) }
        $expected = if ($Directory -or $i -lt $parts.Count-1) { 'directory' } else { 'file' }
        if ($kind -cne $expected) { return 'unreadable' }
    }
    return 'ready'
}
