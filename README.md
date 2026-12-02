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
Download this repo (Code > Download ZIP), unzip it, open a terminal in the folder and run:

```
python server.py
```

It prints an address like `http://192.168.1.23:8800`. Keep the window open.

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
