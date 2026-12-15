@echo off
rem Ebook sesli okuma sunucusu (Chatterbox). Ilk calistirmada her seyi kurar (birkac GB indirir).
cd /d "%~dp0"
where uv >nul 2>nul || (echo uv bulunamadi: https://docs.astral.sh/uv/ adresinden kurun. & pause & exit /b 1)
uv run --python 3.11 server.py
pause
