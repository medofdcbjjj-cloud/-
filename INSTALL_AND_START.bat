@echo off
setlocal
chcp 65001 >nul
title Apple Care - First Run Setup
cd /d "%~dp0"

fltmc >nul 2>&1
if not "%errorlevel%"=="0" (
  echo Requesting Administrator permission...
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-and-start.ps1"
set "SETUP_EXIT=%errorlevel%"

if not "%SETUP_EXIT%"=="0" (
  echo.
  echo SETUP FAILED. No database data was deleted or replaced.
)

echo.
pause
exit /b %SETUP_EXIT%
