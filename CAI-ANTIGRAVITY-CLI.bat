@echo off
title Cai dat & Dang nhap Antigravity CLI (agy) cho Potato OS
echo =========================================================
echo   CAI DAT & KET NOI ANTIGRAVITY CLI (agy) CHO POTATO OS
echo =========================================================
echo.
echo Buoc 1/2: Dang tai va cai dat Antigravity CLI chinh chu tu Google...
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://antigravity.google/cli/install.ps1 | iex"
echo.
set "PATH=%LOCALAPPDATA%\agy\bin;%USERPROFILE%\.local\bin;%PATH%"
echo Buoc 2/2: Kiem tra phien ban va mo man hinh dang nhap Google...
agy --version
echo.
echo [1] Cua so dang nhap Google se hien ra (hoac bam Enter theo huong dan).
echo [2] Dang nhap xong, anh dong cua so nay, quay lai Potato OS (http://localhost:3000)
echo     va bam F5 la thay "Antigravity - San sang" ngay!
echo.
agy
pause
