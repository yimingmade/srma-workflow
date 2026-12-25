@echo off
rem Double-click to set up srma-workflow on Windows. It asks where to set up (Desktop by default).
rem If SmartScreen says "Windows protected your PC": click More info, then Run anyway.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1" %*
set STATUS=%ERRORLEVEL%
echo.
if "%STATUS%"=="0" (echo Setup finished. You can close this window.) else (echo Setup stopped ^(code %STATUS%^). The lines above say why; see docs\TROUBLESHOOTING.md.)
pause
exit /b %STATUS%
