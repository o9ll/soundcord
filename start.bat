@echo off
echo ================================================
echo  SoundCord - Installation et lancement
echo ================================================
echo.

:: Check Node.js
node --version >nul 2>&1
if errorlevel 1 (
    echo [ERREUR] Node.js n'est pas installe.
    echo Telecharge-le sur https://nodejs.org
    pause
    exit /b 1
)

cd /d "%~dp0"

:: Supprimer les anciens node_modules si present (installation precedente echouee)
if exist "node_modules" (
    echo Suppression des anciens node_modules...
    rmdir /s /q node_modules 2>nul
    if exist "node_modules" (
        echo Nettoyage force...
        rd /s /q node_modules
    )
)

:: Supprimer package-lock si present
if exist "package-lock.json" del /f /q package-lock.json

echo Installation des dependances (sql.js - aucune compilation requise)...
npm install
if errorlevel 1 (
    echo [ERREUR] npm install a echoue.
    pause
    exit /b 1
)

echo.
echo Lancement de SoundCord...
npm start
