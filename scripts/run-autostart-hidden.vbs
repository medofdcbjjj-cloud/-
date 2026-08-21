Option Explicit

' run-autostart-hidden.vbs
' Receives: nodePath envPath serverPath
' Runs the Apple Care server invisibly and restarts it if it crashes.
' Respects the manual-stop flag written by STOP_SERVER.bat:
'   If server\data\manual-stop.flag exists, the watchdog waits here instead of
'   restarting.  RESTART_SERVER.bat removes the flag before launching a new instance.

Dim shell, fileSystem, nodePath, envPath, serverPath, projectPath
Dim command, exitCode, stopFlagPath

If WScript.Arguments.Count <> 3 Then WScript.Quit 87

nodePath   = WScript.Arguments(0)
envPath    = WScript.Arguments(1)
serverPath = WScript.Arguments(2)

Set shell      = CreateObject("WScript.Shell")
Set fileSystem = CreateObject("Scripting.FileSystemObject")

projectPath  = fileSystem.GetParentFolderName(fileSystem.GetParentFolderName(serverPath))
stopFlagPath = fileSystem.BuildPath(projectPath, "server\data\manual-stop.flag")

shell.CurrentDirectory = projectPath
command = Quote(nodePath) & " --env-file-if-exists=" & Quote(envPath) & " " & Quote(serverPath)

Do
    ' Run the server process (this call blocks until node.exe exits).
    exitCode = shell.Run(command, 0, True)

    ' After the server exits (crash or shutdown), check the manual-stop flag
    ' before deciding whether to restart.
    Do While fileSystem.FileExists(stopFlagPath)
        ' Manual stop is active. Wait 10 s then check again.
        ' RESTART_SERVER.bat will remove the flag when it wants to start fresh.
        WScript.Sleep 10000
    Loop

    ' No flag — normal crash-recovery delay before restart.
    WScript.Sleep 5000
Loop

Function Quote(value)
    Quote = Chr(34) & value & Chr(34)
End Function
