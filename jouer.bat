@echo off
rem Lance le jeu : petit serveur web local (necessaire pour charger les donnees) + fenetre de jeu.
if "%~1"==":fenetre" goto fenetre
cd /d "%~dp0"
title Reims Bus Simulator
echo.
echo   REIMS BUS SIMULATOR
echo   Le jeu s'ouvre dans une fenetre Edge : http://localhost:8765
echo   Branche la manette PS5 en USB avant, puis appuie sur une touche dans le menu.
echo   Ferme cette fenetre pour arreter le jeu.
echo.
start "" /min cmd /c ""%~f0" :fenetre"
python tools\serve.py 8765 --quiet
if errorlevel 1 (
  echo.
  echo   Le serveur n'a pas pu demarrer : Python est-il installe, ou le jeu deja ouvert ?
  pause
)
goto :eof

:fenetre
rem Edge en mode application avec un profil dedie : la lecture automatique y est autorisee,
rem donc le son demarre sans clic (la manette seule ne debloque pas le son dans un navigateur).
timeout /t 2 /nobreak >nul
set "URL=http://localhost:8765/"
set "PROFIL=%LOCALAPPDATA%\ReimsBusSimulator\edge"
reg query "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" >nul 2>&1
if errorlevel 1 reg query "HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" >nul 2>&1
if errorlevel 1 (
  start "" "%URL%"
) else (
  start "" msedge --app=%URL% --user-data-dir="%PROFIL%" --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check --start-maximized
)
exit
