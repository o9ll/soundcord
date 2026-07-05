@echo off
title SoundCord - Build EXE Portable
color 0A
chcp 65001 > nul

echo.
echo  ==========================================
echo    SoundCord - Construction EXE Portable
echo  ==========================================
echo.

cd /d "%~dp0"

:: Verifier que node est installe
where node >nul 2>&1
if errorlevel 1 (
    echo ERREUR: Node.js n'est pas installe ou pas dans le PATH.
    echo Telecharge-le sur https://nodejs.org
    pause
    exit /b 1
)

echo [1/4] Verification des dependances npm...
if not exist "node_modules\electron-builder" (
    echo Installation des dependances...
    call npm install
    if errorlevel 1 (
        echo ERREUR: npm install a echoue
        pause
        exit /b 1
    )
) else (
    echo Dependances OK.
)

echo.
echo [2/4] Nettoyage du dossier dist precedent...
if exist "dist" (
    rmdir /s /q "dist"
    echo Dossier dist supprime.
) else (
    echo Aucun dist precedent.
)

echo.
echo [3/4] Construction de SoundCord.exe (portable)...
echo Cela peut prendre 1-3 minutes...
echo.

call npx electron-builder build --win portable --x64

if errorlevel 1 (
    echo.
    echo ==========================================
    echo  ERREUR lors du build !
    echo  Verifie les messages d'erreur ci-dessus.
    echo ==========================================
    pause
    exit /b 1
)

echo.
echo [4/4] Verification du fichier...
if exist "dist\SoundCord.exe" (
    echo.
    echo ==========================================
    echo  BUILD REUSSI !
    echo  Fichier : dist\SoundCord.exe
    echo  Lance SoundCord.exe directement - 
    echo  aucune installation requise !
    echo ==========================================
    echo.
    explorer "%~dp0dist"
) else (
    echo.
    echo ATTENTION: SoundCord.exe introuvable dans dist\
    echo Cherche dans le dossier dist ci-dessous :
    dir dist\ 2>nul
)

pause
