@echo off
setlocal
chcp 65001 >nul
title TOEIC Reading Desk
cd /d "%~dp0"
if not exist "server.mjs" if exist "%USERPROFILE%\Desktop\miso\TOEIC\server.mjs" cd /d "%USERPROFILE%\Desktop\miso\TOEIC"
if not exist "server.mjs" (
  echo TOEIC 폴더에서 Start-TOEIC.cmd를 실행해 주세요. 같은 폴더에 server.mjs가 있어야 합니다.
  pause
  exit /b 1
)
set "TOEIC_NODE=node.exe"
where.exe node.exe >nul 2>nul
if errorlevel 1 set "TOEIC_NODE=%ProgramFiles%\nodejs\node.exe"
"%TOEIC_NODE%" -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major>22||major===22&&minor>=9?0:1)" >nul 2>nul
if errorlevel 1 (
  echo Node.js 22.9 이상이 필요합니다.
  pause
  exit /b 1
)
if not defined PORT set "PORT=4317"
set "TOEIC_OPEN_BROWSER=1"
echo TOEIC 홈페이지를 여는 중입니다. 학습하는 동안 이 창을 열어 두세요.
"%TOEIC_NODE%" --env-file-if-exists=.env server.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
