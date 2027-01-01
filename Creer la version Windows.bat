@echo off
chcp 65001 >nul
cd /d "%~dp0"
title DriftLab : version Windows
setlocal

if not exist package.json goto ailleurs
if not exist windows\assembler.mjs goto ailleurs

rem Node.js fabrique le jeu. S'il manque, ou s'il est trop vieux, une copie officielle est rangee a part : rien n'est installe sur le PC.
set "COIN=%LOCALAPPDATA%\DriftLab-outils"
set "SITE=https://nodejs.org/download/release/latest-v22.x"
call :essai
if not errorlevel 1 goto outils
if exist "%COIN%\node\npm.cmd" goto trouve

echo Il manque Node.js, l'outil gratuit qui fabrique le jeu.
echo Je le prends sur son site officiel, environ 35 Mo...
if exist "%COIN%" rmdir /s /q "%COIN%"
mkdir "%COIN%\neuf"
curl -fsSL -o "%COIN%\liste.txt" %SITE%/SHASUMS256.txt
if errorlevel 1 goto sansnode
set "FICHIER="
for /f "tokens=1,2" %%a in ('findstr /c:"-win-x64.zip" "%COIN%\liste.txt"') do (
  set "EMPREINTE=%%a"
  set "FICHIER=%%b"
)
if not defined FICHIER goto sansnode
curl -fL --progress-bar -o "%COIN%\node.zip" %SITE%/%FICHIER%
if errorlevel 1 goto sansnode
rem le fichier recu doit etre exactement celui publie par Node.js
certutil -hashfile "%COIN%\node.zip" SHA256 | findstr /i "%EMPREINTE%" >nul
if errorlevel 1 goto sansnode
echo Je le deballe...
tar -xf "%COIN%\node.zip" -C "%COIN%\neuf"
if errorlevel 1 goto sansnode
move "%COIN%\neuf\%FICHIER:~0,-4%" "%COIN%\node" >nul
if errorlevel 1 goto sansnode
del "%COIN%\node.zip" "%COIN%\liste.txt"

:trouve
set "PATH=%COIN%\node;%PATH%"
call :essai
if errorlevel 1 goto sansnode

:outils
if exist node_modules\vite goto pret
echo Premiere fois : je prepare les outils du projet, une a deux minutes...
call npm ci
if errorlevel 1 call npm install
if errorlevel 1 goto rate

:pret
node windows\assembler.mjs
if errorlevel 1 goto rate
explorer /select,"%~dp0windows\pret\DriftLab.exe"
goto fin

:essai
node -e "process.exit(parseInt(process.versions.node)>=22?0:1)" >nul 2>nul
exit /b %errorlevel%

:sansnode
echo.
echo Node.js n'a pas pu etre pris tout seul. Sa page de telechargement va s'ouvrir :
echo prends la version LTS, installe-la, puis relance ce fichier.
start "" https://nodejs.org/fr/download
goto fin

:rate
echo.
echo Ca n'a pas marche. Fais une photo de cette fenetre et envoie-la a Claude.
goto fin

:ailleurs
echo Ce fichier doit etre dans le dossier du projet complet, a cote de package.json.

:fin
echo.
pause
