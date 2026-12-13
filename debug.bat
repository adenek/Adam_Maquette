@echo off
setlocal
cd /d "%~dp0"
title Decal Studio - Debug

where node.exe >nul 2>nul
if errorlevel 1 goto missing_node
where npm.cmd >nul 2>nul
if errorlevel 1 goto missing_node
node -e "const [major,minor]=process.versions.node.split('.').map(Number); if (major < 22 || (major === 22 && minor < 12)) process.exit(1)"
if errorlevel 1 goto missing_node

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

set "NODE_ENV=development"
echo.
echo Live app:         http://127.0.0.1:5173
echo Local API:        http://127.0.0.1:4317
echo Node debugger:    127.0.0.1:9229
echo Frontend:         press F12 in the browser to open developer tools.
echo Backend:          attach a Node.js debugger to port 9229.
echo Source edits reload automatically. Press Ctrl+C to stop both servers.
echo.
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -Command "$url='http://127.0.0.1:5173'; for ($attempt=0; $attempt -lt 60; $attempt++) { try { $response=Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 1; if ($response.StatusCode -eq 200) { Start-Process $url; exit } } catch {}; Start-Sleep -Seconds 1 }"
call npm.cmd run debug
if errorlevel 1 goto failed
exit /b 0

:missing_node
echo.
echo Install Node.js 22.12 or newer, including npm, then run debug.bat again.
echo Download: https://nodejs.org/
pause
exit /b 1

:failed
echo.
echo The debug server stopped with an error. Read the output above.
echo If a port is already in use, close the other app window and try again.
pause
exit /b 1
