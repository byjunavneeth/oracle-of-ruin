@echo off
rem Oracle of Ruin - one-click start for Windows.
rem Starts the table, opens it in your browser, and prints a public link to share with your group.
cd /d "%~dp0"
title Oracle of Ruin

node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a*100+b >= 2213 ? 0 : 1)" >nul 2>nul || goto :fail

if not exist ".venv\Scripts\python.exe" (
  echo Setting up the character-sheet service...
  python -m venv .venv || goto :fail
  ".venv\Scripts\python.exe" -m pip install -q -r requirements.txt || goto :fail
)

if not exist "node_modules\ws" (
  echo Installing server packages...
  call npm install --silent || goto :fail
)

rem Cloudflare quick tunnel: a free https link for players outside your network (no account needed).
where cloudflared >nul 2>nul
if errorlevel 1 if not exist "tools\cloudflared.exe" (
  echo Downloading cloudflared for the shareable link ^(one time, about 20 MB^)...
  if not exist tools mkdir tools
  curl -L --fail --silent --show-error -o "tools\cloudflared.exe" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
  if errorlevel 1 (
    del /q "tools\cloudflared.exe" >nul 2>nul
    echo Could not download cloudflared. The table will still work on your own network.
  )
)

set ORACLE_TUNNEL=1
set ORACLE_OPEN=1
call npm start
goto :eof

:fail
echo.
echo Setup failed. Make sure Python 3.10+ and Node.js 22.13+ are installed and on PATH.
pause
