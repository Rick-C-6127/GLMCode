@echo off
setlocal
cd /d "%~dp0"
if not exist "runtime\node.exe" (
  echo Please use the Windows release package. See README.md.
  pause
  exit /b 1
)
"runtime\node.exe" "scripts\install-models.mjs" %*
set "result=%errorlevel%"
if "%~1"=="" pause
exit /b %result%
