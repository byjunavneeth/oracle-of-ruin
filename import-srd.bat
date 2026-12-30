@echo off
rem Fills the compendium from a free SRD. See docs\SRD-IMPORT.md.
cd /d "%~dp0"
title Oracle of Ruin - import an SRD
if not exist "tools\programs.bat" goto :not_unpacked
call tools\programs.bat python || goto :stop
%PY% sheets\import_srd.py %*
goto :stop

:not_unpacked
echo.
echo The rest of Oracle of Ruin is not next to this file.
echo Right-click the ZIP file, choose Extract All, and start it from the folder that makes.

:stop
echo.
pause
