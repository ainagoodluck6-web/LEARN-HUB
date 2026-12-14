@echo off
setlocal
set "PROJECT_ROOT=%~dp0"
set "RUNTIME=%LOCALAPPDATA%\LearnHub"
set "MYSQL_SERVER=%RUNTIME%\mysql-runtime\mysql-8.4.13-winx64\bin\mysqld.exe"

if not exist "%PROJECT_ROOT%.env" (
  echo Missing .env. Local database configuration is required.
  pause
  exit /b 1
)
if not exist "%MYSQL_SERVER%" (
  echo Local MySQL is not installed at "%MYSQL_SERVER%".
  pause
  exit /b 1
)

powershell.exe -NoProfile -Command "$client = New-Object System.Net.Sockets.TcpClient; try { $client.Connect('127.0.0.1', 3306); exit 0 } catch { exit 1 } finally { $client.Dispose() }" >nul 2>nul
if errorlevel 1 start "LearnHub MySQL" /min "%MYSQL_SERVER%" --defaults-file="%RUNTIME%\my.ini"

set /a ATTEMPT=0
:wait_for_mysql
powershell.exe -NoProfile -Command "$client = New-Object System.Net.Sockets.TcpClient; try { $client.Connect('127.0.0.1', 3306); exit 0 } catch { exit 1 } finally { $client.Dispose() }" >nul 2>nul
if not errorlevel 1 goto mysql_ready
if %ATTEMPT% GEQ 45 (
  echo Local MySQL did not start. Check "%RUNTIME%\mysql.err".
  pause
  exit /b 1
)
powershell.exe -NoProfile -Command "Start-Sleep -Seconds 1"
set /a ATTEMPT+=1
goto wait_for_mysql

:mysql_ready
curl.exe -fsS --max-time 2 http://127.0.0.1:3000/api/health >nul 2>nul
if not errorlevel 1 (
  set "APP_PORT=3000"
  goto api_ready
)

set "APP_PORT=3000"
powershell.exe -NoProfile -Command "$client = New-Object System.Net.Sockets.TcpClient; try { $client.Connect('127.0.0.1', 3000); exit 0 } catch { exit 1 } finally { $client.Dispose() }" >nul 2>nul
if not errorlevel 1 (
  set "APP_PORT=3001"
  curl.exe -fsS --max-time 2 http://127.0.0.1:3001/api/health >nul 2>nul
  if errorlevel 1 (
    powershell.exe -NoProfile -Command "$client = New-Object System.Net.Sockets.TcpClient; try { $client.Connect('127.0.0.1', 3001); exit 0 } catch { exit 1 } finally { $client.Dispose() }" >nul 2>nul
    if not errorlevel 1 (
      echo LearnHub cannot use port 3000, and port 3001 is also occupied.
      echo Stop the other server or free port 3001, then run this script again.
      pause
      exit /b 1
    )
    start "LearnHub API" /min /d "%PROJECT_ROOT%" cmd.exe /c "set PORT=3001&&set PUBLIC_ORIGIN=http://localhost:3001&&node.exe server.js"
  )
) else (
  start "LearnHub API" /min /d "%PROJECT_ROOT%" node.exe server.js
)

set /a ATTEMPT=0
:wait_for_api
curl.exe -fsS --max-time 2 http://127.0.0.1:%APP_PORT%/api/health >nul 2>nul
if not errorlevel 1 goto api_ready
if %ATTEMPT% GEQ 45 (
  echo LearnHub did not start. Check the LearnHub API window and "%RUNTIME%\mysql.err".
  pause
  exit /b 1
)
powershell.exe -NoProfile -Command "Start-Sleep -Seconds 1"
set /a ATTEMPT+=1
goto wait_for_api

:api_ready
start "" "http://localhost:%APP_PORT%"
echo LearnHub is ready at http://localhost:%APP_PORT%
endlocal
