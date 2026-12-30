' Stock Desk Python Auto-Approver launcher. Runs without a console window.
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = fso.GetParentFolderName(here)
pyw = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\Python\Python312\pythonw.exe"
If Not fso.FileExists(pyw) Then pyw = "pythonw.exe"
args = ""
For Each a In WScript.Arguments
  If a = "--demo" Or a = "--dry-run" Then args = args & " " & a
Next
shell.Run """" & pyw & """ """ & here & "\auto_approver.py"" --quiet" & args, 0, False
