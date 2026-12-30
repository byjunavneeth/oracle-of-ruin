@echo off
rem Oracle of Ruin - put an automatic backup back. Close the table first.
cd /d "%~dp0"
title Oracle of Ruin - restore a backup
if not exist "tools\programs.bat" goto :not_unpacked
call tools\programs.bat node || goto :stop
node --disable-warning=ExperimentalWarning server\restore.js
goto :stop

:not_unpacked
echo.
echo The rest of Oracle of Ruin is not next to this file.
echo Right-click the ZIP file, choose Extract All, and start it from the folder that makes.

:stop
echo.
pause
