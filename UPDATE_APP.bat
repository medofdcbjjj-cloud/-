@echo off
setlocal
chcp 65001 >nul
title Apple Care - Safe Update
cd /d "%~dp0"

fltmc >nul 2>&1
if not "%errorlevel%"=="0" (
  echo Requesting Administrator permission...
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -ArgumentList '%~1' -Verb RunAs"
  exit /b
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\update-app.ps1" -PackagePath "%~1"
set "UPDATE_EXIT=%errorlevel%"
echo.
pause
exit /b %UPDATE_EXIT%
