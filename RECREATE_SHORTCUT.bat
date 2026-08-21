@echo off
setlocal
chcp 65001 >nul
title Apple Care - Recreate Shortcut
cd /d "%~dp0"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\recreate-shortcut.ps1"
set "SHORTCUT_EXIT=%errorlevel%"

if not "%SHORTCUT_EXIT%"=="0" echo Shortcut creation failed. Review the error above.
echo.
pause
exit /b %SHORTCUT_EXIT%
