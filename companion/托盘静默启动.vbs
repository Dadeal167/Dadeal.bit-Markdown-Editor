Option Explicit

Dim fso, shell, dirPath, psScript, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

dirPath = fso.GetParentFolderName(WScript.ScriptFullName)
psScript = dirPath & "\companion_tray.ps1"

If Not fso.FileExists(psScript) Then
    MsgBox "companion_tray.ps1 not found in: " & dirPath, 16, "Dadealbit Local Voice Companion"
    WScript.Quit 1
End If

cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psScript & """"
shell.Run cmd, 0, False
