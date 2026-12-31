@echo off
chcp 65001 >nul
cd /d "%~dp0"
title DriftLab : version Windows

if not exist package.json goto ailleurs
node -v >nul 2>nul
if errorlevel 1 goto sansnode
if exist node_modules goto pret
echo Premiere fois : installation des outils du projet, une a deux minutes...
call npm ci
if errorlevel 1 call npm install

:pret
node windows\assembler.mjs
if errorlevel 1 goto fin
explorer /select,"%~dp0windows\pret\DriftLab.exe"
goto fin

:sansnode
echo Il manque Node.js, gratuit. La page de telechargement va s'ouvrir :
echo prends la version LTS, installe-la, puis relance ce fichier.
start "" https://nodejs.org/fr/download
goto fin

:ailleurs
echo Ce fichier doit etre dans le dossier du projet complet, a cote de package.json.

:fin
echo.
pause
