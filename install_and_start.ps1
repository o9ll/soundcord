# SoundCord - Nettoyage et installation
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " SoundCord - Nettoyage et installation" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

Set-Location $PSScriptRoot

# Supprimer les anciens node_modules avec force
if (Test-Path "node_modules") {
    Write-Host "Suppression des anciens node_modules..." -ForegroundColor Yellow
    try {
        Remove-Item -Recurse -Force -Path "node_modules" -ErrorAction SilentlyContinue
    } catch {
        # Methode alternative si Remove-Item echoue
        & cmd /c "rmdir /s /q node_modules"
    }
    Write-Host "node_modules supprime." -ForegroundColor Green
}

if (Test-Path "package-lock.json") {
    Remove-Item -Force "package-lock.json" -ErrorAction SilentlyContinue
}

Write-Host ""
Write-Host "Installation des dependances..." -ForegroundColor Cyan
& npm install

if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "[ERREUR] npm install a echoue." -ForegroundColor Red
    Read-Host "Appuie sur Entree pour quitter"
    exit 1
}

Write-Host ""
Write-Host "Lancement de SoundCord..." -ForegroundColor Green
& npm start
