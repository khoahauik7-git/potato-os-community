@echo off
title Dang nhap Meta Muse AI (Chrome sach - khong quay vong)
set "MUSE_DIR=%~dp0tools\Muse-Chat-MCP"
set "PROFILE_DIR=%MUSE_DIR%\.muse-profile"
set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"

echo ==============================================================
echo   DANG NHAP META MUSE AI (BANG CHROME SACH, KHONG BI QUAY)
echo ==============================================================
echo.
echo [1] Hay dong cua so Chrome cu cua Muse (neu dang mo).
echo [2] Chrome thuong se mo trang https://muse.ai/ voi profile rieng cua Potato OS.
echo [3] Anh dang nhap Meta + nhap ma xac thuc cho toi khi vao han khung chat Muse.
echo [4] Vao duoc khung chat xong hay DONG CUA SO CHROME DO LAI la xong vinh vien!
echo.
"%CHROME%" --user-data-dir="%PROFILE_DIR%" --remote-debugging-port=9222 --no-first-run --no-default-browser-check "https://muse.ai/"
echo.
echo Da luu phien dang nhap vao Potato OS! Gio anh quay lai http://localhost:3000 de chat Muse AI.
pause
