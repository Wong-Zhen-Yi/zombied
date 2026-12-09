@echo off
setlocal EnableExtensions
rem Double-click / PATH entry for Zombied. All modes go through scripts\zombied.ps1.
set "ROOT=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%scripts\zombied.ps1" %*
set "EC=%ERRORLEVEL%"
if %EC% neq 0 (
  echo.
  echo Launcher exited with code %EC%.
  pause
)
exit /b %EC%
