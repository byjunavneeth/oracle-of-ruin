@echo off
rem Oracle of Ruin - one-click start for Windows.
rem Starts the table, opens it in your browser, and prints a public link to share with your group.
cd /d "%~dp0"
title Oracle of Ruin

if not exist "tools\programs.bat" goto :not_unpacked
call tools\programs.bat node python || goto :stop

rem The character-sheet service has its own folder of Python parts. A half-finished one is made again.
if exist ".venv\Scripts\python.exe" ".venv\Scripts\python.exe" -c "import flask" >nul 2>nul && goto :server
echo Setting up the character-sheet service. This happens once and takes a minute or two...
%PY% -m venv --clear .venv || goto :no_parts
".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt || goto :no_parts

:server
if not exist "node_modules\ws\package.json" (
  echo Installing server packages...
  call npm install --silent || goto :no_parts
)

rem Cloudflare quick tunnel: a free https link for players outside your network (no account needed).
if not defined ORACLE_TUNNEL set ORACLE_TUNNEL=1
if not defined ORACLE_OPEN set ORACLE_OPEN=1
if not "%ORACLE_TUNNEL%"=="1" goto :run
where cloudflared >nul 2>nul && goto :run
if exist "tools\cloudflared.exe" goto :run
echo Downloading cloudflared for the shareable link ^(one time, about 20 MB^)...
curl -L --fail --silent --show-error -o "tools\cloudflared.exe" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" && goto :run
del /q "tools\cloudflared.exe" >nul 2>nul
echo Could not download cloudflared. The table will still work on your own network.

:run
call npm start
if errorlevel 1 goto :stop
goto :eof

:not_unpacked
echo.
echo The rest of Oracle of Ruin is not next to this file.
echo Right-click the ZIP file, choose Extract All, and start it from the folder that makes.
goto :stop

:no_parts
echo.
echo A part could not be fetched. Check that this computer is online, then double-click start.bat again.

:stop
echo.
pause
