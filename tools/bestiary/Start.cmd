@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -Command "Start-Process -FilePath 'node.exe' -ArgumentList 'serve.mjs','--open' -WorkingDirectory (Get-Location).Path -WindowStyle Hidden"
