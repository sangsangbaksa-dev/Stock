' Starts the Stock app again if it stopped during market hours. Never sends orders.
' launch.vbs --logon itself exits outside weekdays 07:30-20:00.
Option Explicit
Dim http, code, dry, port, a, here
port = "31847"
dry = False
For Each a In WScript.Arguments
  If a = "--dry" Then dry = True
  If dry And Left(a, 7) = "--port=" Then port = CStr(CLng(Mid(a, 8)))
Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 3000, 3000, 5000, 5000
On Error Resume Next
http.open "GET", "http://127.0.0.1:" & port & "/", False
http.send
code = Err.Number
On Error GoTo 0
' Only "cannot connect" means the app is down. A slow answer means it is still running.
If dry Then WScript.Echo port & " down=" & (code = -2147012867) & " code=" & code
If dry Or code <> -2147012867 Then WScript.Quit 0
here = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
WScript.Quit CreateObject("WScript.Shell").Run("wscript.exe """ & here & "\launch.vbs"" --logon", 0, True)
