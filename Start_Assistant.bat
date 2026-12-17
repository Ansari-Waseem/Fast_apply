@echo off
title Job Apply Assistant
cd /d "%~dp0"
echo Starting MongoDB (if stopped)...
net start MongoDB >nul 2>&1
echo Opening Live Dashboard at http://127.0.0.1:3848 ...
start "" "http://127.0.0.1:3848"
npm start
pause
