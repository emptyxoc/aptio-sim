@echo off
rem Starts the aptio-sim server and opens it in the browser. Close this window to stop the server.
title aptio-sim server
cd /d "%~dp0"
set "URL=http://localhost:5178/"

rem Already running: only open the page.
netstat -ano -p TCP | findstr /C:"127.0.0.1:5178 " | findstr /C:"0.0.0.0:0 " >nul
if not errorlevel 1 (
  start "" "%URL%"
  exit /b 0
)

rem A Node in .toolchain comes first, then an installed one.
set "NODE=.toolchain\node\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" --version >nul 2>&1
if errorlevel 1 (
  echo Node.js was not found. Install it from https://nodejs.org and start this file again.
  pause
  exit /b 1
)
if not exist "node_modules\vite\bin\vite.js" (
  echo The packages are missing. Run "npm ci" in this folder first.
  pause
  exit /b 1
)

echo Starting aptio-sim. Close this window to stop the server.
"%NODE%" "node_modules\vite\bin\vite.js" --config "packages\app\vite.config.ts" "packages\app" --open "%URL%"
echo.
echo The server has stopped.
pause