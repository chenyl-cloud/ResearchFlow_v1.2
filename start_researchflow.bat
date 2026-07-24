@echo off
setlocal

REM ============================================================
REM ResearchFlow v1.2 Startup Script
REM All messages in ASCII to avoid CMD encoding issues.
REM ============================================================

REM Locate script directory (do not rely on current working dir)
set "APP_DIR=%~dp0"
set "APP_DIR=%APP_DIR:~0,-1%"
set "VENV_PYTHON=%APP_DIR%\.venv\Scripts\python.exe"

REM 1. Check venv exists
if not exist "%VENV_PYTHON%" (
    echo [ERROR] Python not found.
    echo Expected: %VENV_PYTHON%
    echo Please run: python -m venv .venv
    pause
    exit /b 1
)

REM 2. Check port 8000 is free
netstat -ano | findstr ":8000" | findstr "LISTENING" >nul 2>&1
if %errorlevel% equ 0 (
    echo [ERROR] Port 8000 is already in use.
    echo Please stop the existing process first.
    pause
    exit /b 1
)

REM 3. Switch to app directory
cd /d "%APP_DIR%"

echo ============================================================
echo  ResearchFlow v1.2
echo ============================================================
echo  App dir: %APP_DIR%
echo  Python:  %VENV_PYTHON%
echo  URL:     http://127.0.0.1:8000
echo  Stop:    Press Ctrl+C in this window
echo ============================================================
echo.

REM 4. Schedule browser open after 3 seconds (background, non-blocking)
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://127.0.0.1:8000'"

echo Starting backend...
echo Browser will open automatically in 3 seconds.
echo.

REM 5. Run uvicorn in foreground (Ctrl+C stops it directly)
"%VENV_PYTHON%" -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --log-level warning

REM 6. uvicorn exited (via Ctrl+C or error)
echo.
echo Backend stopped.
timeout /t 2 /nobreak >nul 2>&1

endlocal
