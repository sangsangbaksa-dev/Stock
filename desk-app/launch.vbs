' Stock Desk launcher. Runs the local server without a console window.
' Argument "--auto" turns on paper auto trading and real order preparation (never sends orders).
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = fso.GetParentFolderName(here)
args = ""
logon = False
scheduled = False
dry = False
at = Now
For Each a In WScript.Arguments
  If a = "--logon" Then logon = True
  If a = "--scheduled" Then scheduled = True
  If a = "--dry" Then dry = True
  If dry And Left(a, 5) = "--at=" Then at = CDate(Mid(a, 6))
  If a = "--auto" Or a = "--demo" Or a = "--no-window" Then args = args & " " & a
Next
' "--logon": started at Windows sign-in. Only runs on weekdays from 07:30 to 20:00, same mode as --auto.
If logon Or scheduled Then
  minutes = Hour(at) * 60 + Minute(at)
  inHours = Weekday(at, 2) <= 5 And minutes >= 450 And minutes < 1201
  If dry Then WScript.Echo at & " " & inHours
  If dry Or Not inHours Then WScript.Quit 0
  args = " --auto --scheduled"
End If
If dry Then WScript.Quit 0
node = shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
If Not fso.FileExists(node) Then node = "node"
entry = "\server.mjs"
' End scheduled tasks after startup. The local server has its own lifetime.
If InStr(args, " --auto") > 0 Then entry = "\scheduled-launch.mjs"
code = shell.Run("""" & node & """ """ & here & entry & """" & args, 0, True)
If code <> 0 Then
  If entry = "\scheduled-launch.mjs" Then WScript.Quit code
  MsgBox "Stock app could not start (code " & code & ")." & vbCrLf & "No order was sent. Check that no other Stock app is running.", 48, "Stock"
End If
