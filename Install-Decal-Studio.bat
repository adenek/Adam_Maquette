@echo off
setlocal
title Install Decal Studio
set "APP_DIR=%USERPROFILE%\Decal Studio"
set "GIT_TERMINAL_PROMPT=0"
set "GCM_INTERACTIVE=never"

where git.exe >nul 2>nul
if errorlevel 1 (
  echo Install Git for Windows from https://git-scm.com/download/win and try again.
  goto failed
)
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.12 or newer with npm from https://nodejs.org/ and try again.
  goto failed
)
if exist "%APP_DIR%" (
  echo The folder "%APP_DIR%" already exists. No files were changed.
  echo For an existing installation, open launch.bat and update from Settings.
  goto failed
)
git -c credential.helper= -c http.extraHeader= clone --branch main --single-branch https://github.com/adenek/Adam_Maquette.git "%APP_DIR%"
if errorlevel 1 goto failed
echo To open the app again, run "%APP_DIR%\launch.bat".
call "%APP_DIR%\launch.bat"
exit /b %errorlevel%

:failed
pause
exit /b 1
