@echo off
cd /d "%~dp0"
setlocal
set "WALK_NODE=node.exe"
where.exe node.exe >nul 2>nul
if errorlevel 1 set "WALK_NODE=__NODE__"
"%WALK_NODE%" serve.mjs --open
if errorlevel 1 pause
