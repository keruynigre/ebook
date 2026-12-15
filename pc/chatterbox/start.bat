@echo off
rem Ebook sesli okuma sunucusu (Chatterbox). Ilk calistirmada her seyi kurar (birkac GB indirir).
cd /d "%~dp0"
title Ebook sesli okuma (Chatterbox)
where uv >nul 2>nul || (echo uv bulunamadi: https://docs.astral.sh/uv/ adresinden kurun. & pause & exit /b 1)
rem Once internete sormadan (model indirilmisse hizli acilir); olmazsa internetle tekrar dene.
set HF_HUB_OFFLINE=1
uv run --python 3.11 server.py
if errorlevel 1 (
  echo Internetten kontrol edilerek yeniden deneniyor...
  set HF_HUB_OFFLINE=
  uv run --python 3.11 server.py
)
pause
