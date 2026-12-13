@echo off
setlocal
cd /d "%~dp0"
title Decal Studio

where node.exe >nul 2>nul
if errorlevel 1 goto missing_node
where npm.cmd >nul 2>nul
if errorlevel 1 goto missing_node
node -e "const [major,minor]=process.versions.node.split('.').map(Number); if (major < 22 || (major === 22 && minor < 12)) process.exit(1)"
if errorlevel 1 goto missing_node

if exist "node_modules\.decal-studio-update" (
  echo Updating dependencies...
  call npm.cmd ci
  if errorlevel 1 goto failed
)
call npm.cmd ls --depth=0 >nul 2>nul
if errorlevel 1 (
  echo Installing app dependencies. The first launch requires an internet connection.
  if exist "package-lock.json" (
    call npm.cmd ci
  ) else (
    call npm.cmd install
  )
  if errorlevel 1 goto failed
)

echo Building Decal Studio...
call npm.cmd run build
if errorlevel 1 goto failed
if /i "%~1"=="--install" node server\install.js cleanup

echo.
echo Opening http://127.0.0.1:4317 when the app is ready.
echo Keep this window open while using the app. Press Ctrl+C to stop.
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -Command "$url='http://127.0.0.1:4317'; for ($attempt=0; $attempt -lt 60; $attempt++) { try { $response=Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 1; if ($response.StatusCode -eq 200) { Start-Process $url; exit } } catch {}; Start-Sleep -Seconds 1 }"
call npm.cmd start
if errorlevel 1 goto failed
exit /b 0

:missing_node
echo.
echo Install Node.js 22.12 or newer, including npm, then run launch.bat again.
echo Download: https://nodejs.org/
pause
exit /b 1

:failed
echo.
echo Decal Studio could not start. The error is shown above.
echo Try debug.bat for the development server and debugger.
pause
exit /b 1
