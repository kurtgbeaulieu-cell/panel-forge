# Panel Forge - notes for Claude

AI manga maker. Phone app (GitHub Pages, `index.html` + `app.js` + `sw.js`) plus an optional laptop server (`server.py`)
that serves the same app over Wi-Fi and connects it to Stable Diffusion (A1111/Forge `--api`) and Ollama on the laptop.

## Owner's preferences
- Push every change straight to `main` (GitHub Pages serves `main`; the owner's phone app updates from it).
- When changing `app.js`/`index.html`, bump the cache version in `sw.js` (`panel-forge-vN`) and `app.js?v=N` in `index.html`.
- Owner is not technical: give short, plain, step-by-step instructions with exact clicks.
- Adult mode exists for adult manga. Hard rules: adults only (no minors, teens, school settings, childlike bodies),
  no sexual content of real people, and no recreating existing copyrighted characters - original characters only.
  Never weaken the Adult mode safeguards (`MINOR_RX`, `ADULT_POS`, `ADULT_NEG`, `adultCheck` in `app.js`).

## Owner's laptop
- Windows laptop with **Intel UHD integrated graphics only** (no NVIDIA): Stable Diffusion runs on the CPU and is slow
  (minutes per image). Cloud GPU rental (RunPod/Vast.ai) was suggested as the faster option; not built yet
  (would need a setting for a remote Stable Diffusion address).
- Panel Forge lives in a `Panel Forge` folder on the Desktop (extracted from the GitHub ZIP).
- `Install AI (Windows).bat` installs Git, Python 3.10, Ollama (model `dolphin-phi`) and AUTOMATIC1111 WebUI in CPU mode
  into `%USERPROFILE%\Panel Forge AI\stable-diffusion` with a starter SD 1.5 model. Confirmed working on the real
  laptop (2026-12-04).
- The Desktop is inside OneDrive, so Stable Diffusion is kept OUTSIDE it (`%USERPROFILE%\Panel Forge AI`): OneDrive
  locked its files while syncing the 6 GB folder ("Access is denied" / "Couldn't launch python"). The app itself
  stays in `Desktop\Panel Forge`.
- Laptop quirks the installer now handles: winget's `msstore` source fails (cert error) so all installs use
  `--source winget`; AVG Antivirus scans HTTPS, so Python needs `windows-certs.pem` (exported from the Windows cert
  store, set via `PIP_CERT`/`SSL_CERT_FILE`/`REQUESTS_CA_BUNDLE` in `webui-user.bat`); the Stability-AI/stablediffusion
  repo is gone from GitHub, so `STABLE_DIFFUSION_REPO` points at the w-e-w mirror.
- Speed on this laptop (8 GB RAM, CPU only): about 33 s per step, so a 20-step 512px picture takes about 11 minutes.
  `server.py` waits up to 60 minutes per request for that reason.
- `Start Panel Forge.bat` starts Ollama (if installed) and `server.py` (port 8800). It does NOT start Stable Diffusion
  (owner's choice, 2026-12-04): the owner draws with Pollinations, and SD uses most of the 8 GB RAM.
- Open problem: laptop SD drawing through `server.py` fails. Python-to-Python localhost responses of ~700 KB get
  reset (WinError 10054) about 19 s into sending, even with no wait; PowerShell calling SD directly works.
  Suspected AVG Web Shield, not confirmed.
- Next steps planned: confirm the install works, help add better anime/adult-capable SD models and an IP-Adapter
  model for character reference (ControlNet), then make a test character and page.

## Main features (all in `app.js`)
Character creator (name + one description, full-body portrait, expression sheet), chapters/pages/panels,
"Make whole chapter with AI" (plan -> pages, then review, then "Draw all empty panels" queue), strict story prompts,
head-count/"others"/outfits/places in image prompts, character reference via ControlNet IP-Adapter (laptop),
movable bubbles + sound effects, crop/zoom, try 3 versions, fix a spot (inpaint, laptop), art history, undo,
story memory, export PDF/CBZ, share chapter as one HTML file, backups, Pollinations (online) with user API key in Settings.
