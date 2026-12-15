@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
if not exist "runtime\node.exe" (
  echo Download and extract the Windows package before starting AI Pulse.
  pause
  exit /b 1
)
"runtime\node.exe" "desktop\start.cjs"
if errorlevel 1 pause
