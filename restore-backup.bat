@echo off
rem Oracle of Ruin - put an automatic backup back. Close the table first.
cd /d "%~dp0"
title Oracle of Ruin - restore a backup
node --disable-warning=ExperimentalWarning server\restore.js
echo.
pause
