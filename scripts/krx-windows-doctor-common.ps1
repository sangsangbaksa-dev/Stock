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
