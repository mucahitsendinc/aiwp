# Architecture / Mimari

```
src/                      React + TypeScript UI (Vite)
  App.tsx                 app state, events, autopilot, scheduler loop
  api.ts                  typed wrappers around Tauri commands (invoke)
  components/             Sidebar, ChatView, Bubble, Composer, InfoPanel, Settings, AiChat, …
  themes.ts / themes.css  theme registry + styles
  xlate.ts                shared-language translation helpers
  autopilot.ts            stalling-mode prompt + parser
  scheduler.ts            scheduled messages & reminders (localStorage)
src-tauri/src/            Rust backend
  wa.rs                   WhatsApp connection (whatsapp-rust), event → DB → UI events
  commands.rs             all #[tauri::command]s (send, media, groups, AI tools, voice clone…)
  db.rs                   SQLite (messages, chats, contacts, settings, folded-text search)
  ai.rs                   AI providers (OpenAI-compatible, Anthropic, local CLI)
  mcp.rs                  local MCP server (127.0.0.1, bearer token)
  tts/*.py                voice-clone helper scripts (XTTS, Whisper) run in an isolated venv
```

**Data flow:** WhatsApp event → `wa.rs` parses & stores in SQLite → emits a Tauri event (`wa://message`, …) → React updates. UI actions call `api.*` → Rust command → WhatsApp / DB.

**Local data:** app‑data dir `com.aiwp.app` (`aiwp.db`, `whatsapp.db`, `media/`, `tts/`).

**Testing UI without a phone:** mock `window.__TAURI_INTERNALS__.invoke` and run the Vite dev server in a browser (Playwright works well) — handy for screenshots with fake data.
