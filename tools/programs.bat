@echo off
rem Used by the .bat files in the folder above. They name what they need: node, python, or both.
rem Looks for each program and offers to install it with winget, the installer that comes with Windows.
rem Sets PY to the command for Python. Ends with an error when something is still missing.

:next
if "%~1"=="" exit /b 0
call :%~1 || exit /b 1
shift
goto :next

:node
call :has_node && exit /b 0
rem Just installed, this window does not know it yet: look where its installer puts it.
set "PATH=%ProgramFiles%\nodejs;%PATH%"
call :has_node && exit /b 0
echo.
echo Node.js 22.13 or later was not found. It is a free program that runs the table.
call :offer OpenJS.NodeJS.LTS
call :has_node && exit /b 0
echo.
echo Node.js is still missing. Install it from https://nodejs.org/en/download
echo Then double-click this file again.
exit /b 1

:python
call :has_python && exit /b 0
echo.
echo Python 3.10 or later was not found. It is a free program that runs the character sheets.
call :offer Python.Python.3.14
call :has_python && exit /b 0
echo.
echo Python is still missing. Install it from https://www.python.org/downloads/
echo Tick "Add python.exe to PATH" on its first screen, then double-click this file again.
exit /b 1

:has_node
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a*100+b >= 2213 ? 0 : 1)" >nul 2>nul
exit /b %errorlevel%

rem On the PATH, through its launcher, or where its installer puts it.
:has_python
set "PY=python"
call :try_python && exit /b 0
set "PY=py -3"
call :try_python && exit /b 0
for /d %%d in ("%LocalAppData%\Programs\Python\Python3*" "%ProgramFiles%\Python3*") do (
  set PY="%%~d\python.exe"
  call :try_python && exit /b 0
)
set "PY="
exit /b 1

:try_python
%PY% -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>nul
exit /b %errorlevel%

:offer
where winget >nul 2>nul || exit /b 1
choice /c YN /m "Install it now"
if errorlevel 2 exit /b 1
winget install --id %~1 --exact --source winget
exit /b %errorlevel%
