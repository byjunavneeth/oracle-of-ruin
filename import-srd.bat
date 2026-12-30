@echo off
rem Fills the compendium from a free SRD. See docs\SRD-IMPORT.md.
cd /d "%~dp0"
title Oracle of Ruin - import an SRD
set PY=python
if exist ".venv\Scripts\python.exe" set PY=.venv\Scripts\python.exe
"%PY%" sheets\import_srd.py %*
echo.
pause
