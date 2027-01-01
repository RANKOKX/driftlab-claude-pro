@echo off
chcp 65001 >nul
cd /d "%~dp0"
title DriftLab : preparer le projet pour Claude

if not exist package.json goto ailleurs
if exist driftlab-complet.zip del driftlab-complet.zip
echo Je rassemble le projet, sans les gros dossiers inutiles...
tar -a -c -f driftlab-complet.zip --exclude=node_modules --exclude=dist --exclude=.git --exclude=pret --exclude=lanceur.exe --exclude=driftlab-complet.zip --exclude=*.log --exclude=.env --exclude=.env.* .
if errorlevel 1 goto rate
echo.
echo C'est pret : driftlab-complet.zip
echo Le dossier s'ouvre : glisse ce fichier dans la conversation avec Claude.
explorer /select,"%~dp0driftlab-complet.zip"
goto fin

:rate
echo.
echo Le zip n'a pas pu etre fait. Fais une photo de cette fenetre et envoie-la a Claude.
goto fin

:ailleurs
echo Ce fichier doit etre dans le dossier du projet complet, a cote de package.json.

:fin
echo.
pause
