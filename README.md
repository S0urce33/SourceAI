# Source

A lightweight, responsive AI chat interface powered by hosted Qwen3.5 4B.
Website visitors do not need to install Ollama or download the model.

## Hosted inference

The static website sends streaming chat requests to the public HTTPS endpoint
configured in `config.js`. The inference service runs separately on the
operator's GPU host; this repository contains the website frontend only.

The API endpoint must accept `POST /api/chat`, stream newline-delimited JSON
chat responses, and allow requests from `https://sourceai.wasmer.app`. Do not
put API keys or other secrets in `config.js`; it is public browser code.

Conversations and the selected theme are saved in the visitor's browser's
local storage. Available themes include Sage, Catppuccin Latte and Mocha,
Midnight Red, and Drunken Goddess Reflux.
