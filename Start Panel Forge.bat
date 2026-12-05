@echo off
title Panel Forge
cd /d "%~dp0"
rem Art is drawn with Pollinations (online). Stable Diffusion is NOT started automatically: it uses most of
rem this laptop's memory. To use it, double-click webui-user.bat in %USERPROFILE%\Panel Forge AI\stable-diffusion first.
rem Start the story AI if it is installed (see "Install AI (Windows).bat").
if exist "%LocalAppData%\Programs\Ollama\ollama.exe" start "" /min "%LocalAppData%\Programs\Ollama\ollama.exe" serve
where py >nul 2>nul && (py -3 server.py & goto end)
where python >nul 2>nul && (python server.py & goto end)
echo Python is not installed. Get it from https://www.python.org/downloads/
echo (tick "Add python.exe to PATH" during install), then double-click this file again.
:end
pause
