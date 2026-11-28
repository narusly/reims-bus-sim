@echo off
rem Met a jour les annonces vocales : extraits Citura (video dans Telechargements) + fichiers de game\audio\voix
cd /d "%~dp0"
set "VIDEO=%USERPROFILE%\Downloads\Annonce Vocal tramway Omsi citura 2018.mp4"
if not exist "%VIDEO%" (
  echo   Video introuvable : %VIDEO%
  echo   Remets-la dans Telechargements, puis relance.
  pause
  exit /b 1
)
python -I tools\cut_citura.py "%VIDEO%" game\audio\citura game\audio\voix
echo.
echo   Termine. Relance jouer.bat (ou F5 dans le jeu) pour entendre les annonces.
pause
