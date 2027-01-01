# Source

A lightweight, responsive AI chat interface powered by a local Ollama model.

## Requirements

- [Ollama](https://ollama.com/) running on `http://127.0.0.1:11434`
- The `qwen3.5:4b` model available in Ollama

Start the model with:

```powershell
ollama run qwen3.5:4b
```

Then open `index.html` in a browser. The chat sends requests directly to
Ollama's local `/api/chat` endpoint; no app server or API key is required.
Conversations and the selected theme are saved in that browser's local storage.
Available themes include Sage, Catppuccin Latte and Mocha, Midnight Red, and
Drunken Goddess Reflux.

The website is live at https://sourceai.wasmer.app/

## Files

- `index.html` — app markup
- `style.css` — responsive layout and color themes
- `index.js` — chat, Ollama streaming, theme selection, and local history
- `femme-soule.png` — theme avatar image
