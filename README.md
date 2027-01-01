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

Guest conversations and the selected theme are saved in the visitor's browser.
Google sign-in can sync conversations across devices when configured with
Supabase. See [`supabase/README.md`](./supabase/README.md) for setup steps and
the per-user row-level security schema. Buy Me a Coffee donation links are also
configured there. Available themes include Sage, Catppuccin Latte and Mocha,
Midnight Red, and Drunken Goddess Reflux.
