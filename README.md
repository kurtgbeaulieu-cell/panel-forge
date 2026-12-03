# Panel Forge
AI manga maker for your phone. Open the GitHub Pages link in Chrome and tap Install app.

That **phone mode** draws with Pollinations (online). Pollinations applies its own content rules.

## Laptop mode (your own AI, no filters)
Your laptop/PC does the drawing and writing; you still use the app on your phone over Wi-Fi.

### 1. Install the AI on the laptop (once)
- **Art:** install [Stable Diffusion WebUI Forge](https://github.com/lllyasviel/stable-diffusion-webui-forge) (or AUTOMATIC1111).
  Put the model(s) you want in its `models/Stable-diffusion` folder. The model decides what it can draw.
  Start it **with the API on**: add `--api` to `COMMANDLINE_ARGS` in `webui-user.bat` (Windows) / `webui-user.sh` (Mac/Linux).
- **Story (optional):** install [Ollama](https://ollama.com) and pull a model, e.g. `ollama pull llama3.1`.
- **Python 3** (python.org; on Windows tick "Add python to PATH").

### 2. Start Panel Forge on the laptop
Download this repo (Code > Download ZIP) and unzip it. Then double-click:
- **Windows:** `Start Panel Forge.bat`
- **Mac:** `Start Panel Forge.command` (the first time: right-click > Open)

(Or in a terminal: `python server.py`.) It prints an address like `http://192.168.1.23:8800` and opens the app on the laptop. Keep the window open.

### 3. Open it on your phone
- Phone on the **same Wi-Fi**, open that address in Chrome. Settings should say *Laptop server connected*.
- In Settings choose **Stable Diffusion on laptop** for drawing and **Ollama on laptop** for the story AI.
- Optional: Chrome menu > Add to Home screen.
- If the phone can't connect: allow Python through the laptop's firewall (Windows asks the first time - tick *Private networks*).

### Moving your manga between phone mode and laptop mode
They are separate copies of the app, so each keeps its own manga. In the old one open the manga > **Save backup**;
in the new one tap **Restore a backup file** on the home screen.

## Adult mode (18+)
Settings > **Adult mode**. For adult manga with adult characters only:
every image and story prompt states that all characters are adults (25+), child-like terms are added to the negative prompt,
and anything involving minors, teens or school settings is blocked, along with the Chibi style.

## Character reference (laptop mode)
Each character's drawing is sent with every panel they appear in, so their face, hair and look stay the same while
pose, action and clothing follow the scene. Needs ControlNet (built into Forge) and an **IP-Adapter** model in its
ControlNet models folder - a "plus face" or "FaceID" model keeps the face but lets outfits change.
In the app: Settings > Character reference > **Find IP-Adapter models on laptop**. Lower *Strength* gives more freedom to change pose/outfit.

## Use laptop mode away from home (free)
Install [Tailscale](https://tailscale.com) on the laptop **and** the phone and sign in to the same account on both.
Start Panel Forge as usual: it also prints an *Away from home (Tailscale)* address (`http://100.x.y.z:8800`).
Open that on your phone from anywhere - the laptop just needs to be on and running Panel Forge.
