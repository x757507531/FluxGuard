@echo off
cd /d "%~dp0"
if exist "FluxGuard.exe" (
  start "" "FluxGuard.exe" --open
  exit /b
)
node server.js --open
if errorlevel 1 pause
