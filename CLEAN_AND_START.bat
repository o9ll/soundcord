@echo off
echo ================================================
echo  SoundCord - Nettoyage + Installation
echo ================================================
echo.
echo Lancement du script PowerShell de nettoyage...
powershell -ExecutionPolicy Bypass -File "%~dp0install_and_start.ps1"
pause
