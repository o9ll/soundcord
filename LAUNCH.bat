@echo off
echo ================================================
echo  SoundCord - Lancement rapide
echo ================================================
echo.

cd /d "%~dp0"

:: Si node_modules manque, installer d'abord
if not exist "node_modules" (
    echo node_modules absent, installation en cours...
    npm install
    if errorlevel 1 (
        echo [ERREUR] npm install a echoue.
        pause
        exit /b 1
    )
)

echo Lancement de SoundCord...
npm start
