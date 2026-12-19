@echo off
cd /d "%~dp0"
setlocal
set "WALK_NODE=node.exe"
where.exe node.exe >nul 2>nul
if errorlevel 1 set "WALK_NODE=__NODE__"
set "WALK_ENV="
if not "%~1"=="" set "WALK_ENV=--mill-env=%~f1"
"%WALK_NODE%" serve.mjs --open __MODE__ "%WALK_ENV%"
if errorlevel 1 pause
