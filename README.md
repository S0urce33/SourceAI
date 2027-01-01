# Source

A lightweight, responsive AI chat interface powered by a local Ollama model.

## Requirements

- [Ollama](https://ollama.com/)
- The `qwen3.5:4b` model available in Ollama

Start the model with:

```powershell
ollama run qwen3.5:4b
```

Then open `index.html` in a browser. The chat sends requests directly to
Ollama's local `/api/chat` endpoint; no app server or API key is required.
Conversations and the selected theme are saved in that browser's local storage.

The website is live at https://sourceai.wasmer.app/
