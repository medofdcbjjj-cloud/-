@echo off
setlocal
chcp 65001 >nul
title Apple Care - Stop For Transfer
cd /d "%~dp0"

fltmc >nul 2>&1
if not "%errorlevel%"=="0" (
  echo Requesting Administrator permission...
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-for-transfer.ps1"
set "STOP_EXIT=%errorlevel%"

if not "%STOP_EXIT%"=="0" (
  echo.
  echo STOP FAILED. Review the error above before copying the project.
)

echo.
pause
exit /b %STOP_EXIT%
