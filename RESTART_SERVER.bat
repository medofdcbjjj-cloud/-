@echo off
setlocal
chcp 65001 >nul
title Apple Care - Restart Server
cd /d "%~dp0"

fltmc >nul 2>&1
if not "%errorlevel%"=="0" (
  echo Requesting Administrator permission...
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\restart-server.ps1"
set "RESTART_EXIT=%errorlevel%"

if not "%RESTART_EXIT%"=="0" (
  echo.
  echo RESTART FAILED. Review the error above.
)

echo.
pause
exit /b %RESTART_EXIT%
