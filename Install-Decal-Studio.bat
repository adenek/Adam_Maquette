@echo off
setlocal DisableDelayedExpansion
title Install Decal Studio
cd /d "%~dp0" || goto failed
set "GIT_TERMINAL_PROMPT=0"
set "GCM_INTERACTIVE=never"

where git.exe >nul 2>nul
if errorlevel 1 (
  echo Install Git for Windows from https://git-scm.com/download/win and try again.
  goto failed
)
where npm.cmd >nul 2>nul
if not errorlevel 1 node -e "const [major,minor]=process.versions.node.split('.').map(Number); if (major < 22 || (major === 22 && minor < 12)) process.exit(1)"
if errorlevel 1 (
  echo Install Node.js 22.12 or newer with npm from https://nodejs.org/ and try again.
  goto failed
)
if exist ".git" (
  git config --local --fixed-value --get remote.origin.url "https://github.com/adenek/Adam_Maquette.git" >nul || goto occupied
  if not exist "launch.bat" goto occupied
  echo Decal Studio is already here. Use Settings to update it.
  call launch.bat --install
  exit /b
)

set "STAGE=.decal-install-%RANDOM%-%RANDOM%"
mkdir "%STAGE%" || goto failed
git -c credential.helper= -c http.extraHeader= clone --branch main --single-branch https://github.com/adenek/Adam_Maquette.git "%STAGE%"
if errorlevel 1 (
  rmdir "%STAGE%" 2>nul
  goto failed
)
rem Read the whole block before replacing this bootstrap with the tracked copy.
(
  node "%STAGE%\server\install.js" setup "%~nx0" || (pause & exit /b 1)
  echo To open the app again, run launch.bat in this folder.
  call launch.bat --install
  exit /b
)

:occupied
echo This folder contains another checkout. Place the installer in an empty folder.
:failed
pause
exit /b 1
