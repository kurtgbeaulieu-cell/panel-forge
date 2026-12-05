@echo off
title Panel Forge - installing the AI
cd /d "%~dp0"
echo.
echo  ==========================================================
echo   Panel Forge: installing the AI on this computer
echo   This downloads several GB and can take 30-60 minutes.
echo   Leave this window open. Click Yes if Windows asks.
echo  ==========================================================
echo.

where winget >nul 2>nul
if errorlevel 1 goto nowinget

echo [1/5] Installing Git...
winget install -e --source winget --id Git.Git --silent --accept-package-agreements --accept-source-agreements
echo.
echo [2/5] Installing Python 3.10 (needed by Stable Diffusion)...
winget install -e --source winget --id Python.Python.3.10 --scope user --silent --accept-package-agreements --accept-source-agreements
echo.
echo [3/5] Installing Ollama (story AI)...
winget install -e --source winget --id Ollama.Ollama --silent --accept-package-agreements --accept-source-agreements
echo.

set "GIT=%ProgramFiles%\Git\cmd\git.exe"
if not exist "%GIT%" set "GIT=git"
set "PY310=%LocalAppData%\Programs\Python\Python310\python.exe"
set "OLLAMA=%LocalAppData%\Programs\Ollama\ollama.exe"
if not exist "%OLLAMA%" set "OLLAMA=ollama"

rem Stable Diffusion lives outside OneDrive: OneDrive locks its files while syncing and it is 6+ GB.
set "SD=%USERPROFILE%\Panel Forge AI\stable-diffusion"
if not exist "%USERPROFILE%\Panel Forge AI" mkdir "%USERPROFILE%\Panel Forge AI"

echo [4/5] Downloading Stable Diffusion WebUI...
if exist "%SD%\webui.bat" goto haveSD
"%GIT%" clone --depth 1 https://github.com/AUTOMATIC1111/stable-diffusion-webui.git "%SD%"
if errorlevel 1 goto failSD
:haveSD
rem Let Python trust the same certificates as Windows (needed when antivirus like AVG scans secure web traffic).
set "CERTS=%SD%\windows-certs.pem"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$o=foreach($c in (Get-ChildItem Cert:\LocalMachine\Root,Cert:\CurrentUser\Root)){'-----BEGIN CERTIFICATE-----';[Convert]::ToBase64String($c.RawData,'InsertLineBreaks');'-----END CERTIFICATE-----'}; Set-Content -Encoding ascii -Path $env:CERTS -Value $o"
rem Settings for a computer without an NVIDIA card (runs on the processor).
(
echo @echo off
echo set PIP_CERT=%CERTS%
echo set SSL_CERT_FILE=%CERTS%
echo set REQUESTS_CA_BUNDLE=%CERTS%
echo rem The original Stability-AI repo was removed from GitHub; use the WebUI maintainer's mirror.
echo set STABLE_DIFFUSION_REPO=https://github.com/w-e-w/stablediffusion.git
echo set PYTHON=%PY310%
echo set GIT=
echo set VENV_DIR=
echo set TORCH_COMMAND=pip install torch==2.1.2 torchvision==0.16.2 --extra-index-url https://download.pytorch.org/whl/cpu
echo set COMMANDLINE_ARGS=--api --use-cpu all --skip-torch-cuda-test --no-half --precision full --skip-version-check --no-download-sd-model
echo call webui.bat
) > "%SD%\webui-user.bat"
if not exist "%SD%\models\Stable-diffusion" mkdir "%SD%\models\Stable-diffusion"
echo.
echo     Downloading a starter art model (about 2 GB)...
if not exist "%SD%\models\Stable-diffusion\v1-5-pruned-emaonly.safetensors" curl -L --fail -o "%SD%\models\Stable-diffusion\v1-5-pruned-emaonly.safetensors" https://huggingface.co/stable-diffusion-v1-5/stable-diffusion-v1-5/resolve/main/v1-5-pruned-emaonly.safetensors
echo.

echo [5/5] Downloading the story AI model (about 1.6 GB)...
start "" "%OLLAMA%" serve
timeout /t 5 /nobreak >nul
"%OLLAMA%" pull dolphin-phi
echo.

echo  ==========================================================
echo   Done! Now double-click "Start Panel Forge".
echo   The first start of Stable Diffusion sets itself up and
echo   takes 10-20 minutes - after that it starts in about a minute.
echo   You can put other art models (.safetensors) in:
echo   %SD%\models\Stable-diffusion
echo  ==========================================================
goto end

:nowinget
echo Windows' app installer (winget) is missing.
echo Open the Microsoft Store, search for "App Installer", install or update it,
echo then double-click this file again.
goto end

:failSD
echo Downloading Stable Diffusion failed. Check your internet and double-click this file again.

:end
echo.
pause
