@echo off
chcp 65001 >nul
title Potato OS — Tu dong cap nhat (Giu nguyen du lieu)
cd /d "%~dp0"

echo ========================================================
echo    POTATO OS — TU DONG CAP NHAT PHIEN BAN MOI
echo    (Du lieu data/ va Second Brain vault/ duoc bao toan 100%%)
echo ========================================================
echo.

where git >nul 2>&1
if errorlevel 1 (
  echo [LOI] May chua cai Git. Tai Git tai: https://git-scm.com/download/win
  pause
  exit /b 1
)

if not exist ".git" (
  echo [LOI] Thu muc nay khong phai kho Git. Hay tai bang lenh git clone tu GitHub!
  pause
  exit /b 1
)

:: 1. Sao luu an toan data/ va vault/
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set STAMP=%%i
set BKDIR=backups\pre-update-%STAMP%
mkdir "%BKDIR%" >nul 2>&1
if exist "data\potato.db" copy /Y "data\potato.db" "%BKDIR%\potato.db" >nul 2>&1
if exist "vault" xcopy /E /I /Q /Y "vault" "%BKDIR%\vault" >nul 2>&1
echo [1/4] Da sao luu an toan du lieu vao %BKDIR%

:: 2. Tai code moi nhat tu GitHub
echo [2/4] Dang tai ban cap nhat moi nhat tu GitHub...
git fetch origin main
if errorlevel 1 (
  echo [LOI] Khong ket noi duoc GitHub. Kiem tra mang va thu lai!
  pause
  exit /b 1
)

git pull --ff-only origin main
if errorlevel 1 (
  echo [INFO] Dong bo sach ma nguon theo origin/main (khong cham vao data/ va vault/)...
  git reset --hard origin/main
)

:: 3. Cap nhat thu vien
echo [3/4] Dang cap nhat thu vien (npm install)...
call npm.cmd install --no-audit --no-fund
if errorlevel 1 (
  echo [LOI] npm install gap loi!
  pause
  exit /b 1
)

:: 4. Build ban moi
echo [4/4] Dang dong goi ban moi (npm run build)...
call npm.cmd run build
if errorlevel 1 (
  echo [LOI] Build gap loi! Du lieu cu cua ban van an toan tai %BKDIR%.
  pause
  exit /b 1
)

echo.
echo ========================================================
echo    CAP NHAT THANH CONG! Dang mo lai Potato OS...
echo ========================================================
call "%~dp0start.bat"
