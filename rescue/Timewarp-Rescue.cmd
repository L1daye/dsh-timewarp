@echo off
setlocal
chcp 65001 >nul
title 时间回溯 · 救援
set "HERE=%~dp0"
set "STORE=%USERPROFILE%\.dsh\timewarp"

set "NODE="
where node >nul 2>nul && set "NODE=node"
if not defined NODE if exist "D:\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe" set "NODE=D:\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE if exist "C:\Program Files\nodejs\node.exe" set "NODE=C:\Program Files\nodejs\node.exe"

if not defined NODE (
  echo 找不到 node.exe。装一个 Node.js，或把 DSH 的运行时 node 放到 PATH 里。
  pause
  exit /b 1
)

if not exist "%STORE%" (
  echo 没找到快照库：%STORE%
  echo 如果你的 DSH_HOME 不在默认位置，把本文件的 STORE 改成对应路径。
  pause
  exit /b 1
)

"%NODE%" "%HERE%server.mjs" --store "%STORE%"
pause