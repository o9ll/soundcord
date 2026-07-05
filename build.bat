@echo off
echo ================================================
echo  SoundCord - Build .exe
echo ================================================
echo.

cd /d "%~dp0"

if not exist "node_modules" (
    echo Installation des dependances...
    npm install
)

echo Compilation en cours...
npm run build

echo.
echo Build termine ! Fichier dans le dossier dist/
pause
