@echo off
chcp 65001 >nul
title Potato OS — http://localhost:3000
cd /d "%~dp0"

if not exist "node_modules" (
  echo [INFO] Lan dau chay -> Tu dong goi install.bat...
  call "%~dp0install.bat"
  exit /b 0
)

if not exist ".next" (
  echo [INFO] Chua co ban build -> Dang build Potato OS...
  call npm.cmd run build
  if errorlevel 1 (
    echo [LOI] Build that bai!
    pause
    exit /b 1
  )
)

echo ========================================================
echo    POTATO OS DANG CHAY TAI: http://localhost:3000
echo    Giu cua so nay mo khi dang su dung (dong la tat app)
echo ========================================================
start "" http://localhost:3000
call npm.cmd run start
pause
