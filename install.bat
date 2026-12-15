@echo off
chcp 65001 >nul
title Potato OS — Cai dat 1 cham
cd /d "%~dp0"

echo ========================================================
echo    POTATO OS — CAI DAT NHANH 1 CHAM (WINDOWS)
echo ========================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [LOI] May ban chua cai Node.js ^(yeu cau Node.js 22+^).
  echo Vui long tai Node.js LTS tai: https://nodejs.org
  echo Sau khi cai xong, mo lai file install.bat nay nhe!
  pause
  exit /b 1
)

echo [1/3] Dang cai dat thu vien Potato OS ^(npm install^)...
call npm.cmd install --no-audit --no-fund
if errorlevel 1 (
  echo [LOI] Khong the cai dat thu vien. Kiem tra ket noi mang va thu lai!
  pause
  exit /b 1
)

echo.
echo [2/3] Dang dong goi he thong ^(npm run build^)...
call npm.cmd run build
if errorlevel 1 (
  echo [LOI] Build that bai. Vui long xem thong bao o tren.
  pause
  exit /b 1
)

echo.
echo [3/3] Cai dat hoan tat! Dang khoi dong Potato OS...
echo Tai khoan mac dinh: admin@potato.os / potato123
echo ^(Nho doi mat khau trong muc Nhan su sau khi dang nhap!^)
echo.
call "%~dp0start.bat"
