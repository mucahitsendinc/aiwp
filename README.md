<div align="center">

# AIWP

**A fast, themeable desktop WhatsApp client with built-in AI — for macOS (Apple Silicon) and Windows.**

English · [Türkçe](README.tr.md)

![Main window](docs/screenshots/main-dark.png)

</div>

> ⚠️ **Unofficial.** AIWP is an independent project, not affiliated with or endorsed by WhatsApp or Meta. It talks to WhatsApp through the unofficial [`whatsapp-rust`](https://github.com/oxidezap/whatsapp-rust) library as a *linked device* (like WhatsApp Web). Using unofficial clients may violate WhatsApp's Terms of Service and could put your account at risk. Use at your own risk, preferably with a secondary number first.

## Features

**WhatsApp essentials** — everything you expect from a desktop client: text, images, video, documents, voice messages, stickers (favorites & history), polls (with voter names), reactions, replies (double‑click), forwarding, mentions (`@` picker in groups), edit & star messages, groups (create, invite link, admin settings, disappearing messages), statuses & channels, typing indicators, blue ticks, link previews, full‑text search that jumps to the message and highlights it, deleted‑message keeping, chat labels, archive/pin/mute.

**AI built in** — bring your own provider: OpenAI, DeepSeek, Claude API, any OpenAI‑compatible gateway (Ollama, LM Studio…), or a local CLI such as Claude Code / Codex.
- 💬 **AI Chat** — ask questions about your messages ("who wrote last?", "what did Ali ask yesterday?").
- 🧠 **Watch mode** — scores unread messages by urgency and shows a compact AI digest/suggested replies badge.
- ✍️ **AI writing assistant** — fix, shorten, make polite/formal/casual, or translate your draft before sending.
- 🌐 **Shared‑language mode (per chat)** — pick a common language; incoming messages (and voice messages) get a Turkish/own‑language translation underneath; you write in your language and the message is sent translated, with your original appended.
- 🎙️ **Speak in your own voice** — with the optional local voice‑clone (XTTS + Whisper), record a voice message in your language and it is delivered in the chosen language **in your own cloned voice**. Runs fully on your computer.
- 🛡️ **Stalling mode** — AI politely keeps a 1:1 chat warm while you're busy without ever making decisions; it hands over to you if someone sincerely asks whether they're talking to a bot.
- 📝 **Per‑contact notes** — a system‑prompt style note per person (auto‑generated from your chat style) used by suggestions, AI chat and stalling mode.
- ⏰ Scheduled messages, reminders, "waiting for reply" filter.
- 🔌 **MCP server** — let Claude Code or any MCP client read/search/send through your local app (token‑protected, localhost only).

**Languages** — Turkish and English UI (auto-detected, switch in *Settings → Appearance*); more languages are one JSON file away — see [CONTRIBUTING](CONTRIBUTING.md).

**Themes** — 16 themes including Minecraft, Cyberpunk, Synthwave, Matrix, Retro Amber (CRT), Game Boy, Space, Dracula, Nord, Sakura and more.

| Cyberpunk | Minecraft | Synthwave |
|---|---|---|
| ![](docs/screenshots/theme-cyberpunk.png) | ![](docs/screenshots/theme-minecraft.png) | ![](docs/screenshots/theme-synthwave.png) |
| **Matrix** | **Sakura** | **Nord** |
| ![](docs/screenshots/theme-matrix.png) | ![](docs/screenshots/theme-sakura.png) | ![](docs/screenshots/theme-nord.png) |

## Install

Download the installer for your system from the [Releases](../../releases) page:

- **macOS (Apple Silicon)** — `.dmg`. The app is not notarized; on first launch right‑click → *Open*, or run `xattr -cr /Applications/AIWP.app`.
- **Windows 10/11** — `.msi` / `.exe` setup. If SmartScreen warns, choose *More info → Run anyway*.

Then open the app and scan the QR code from *WhatsApp → Settings → Linked devices → Link a device*.

### Optional: voice clone (speak your own voice in another language)

*Settings → Voice clone*: **1) Install** → **2) Train your voice** (read the shown text for ~25 s) → **3) Try it**.
Needs ~5 GB of disk space and Python 3.10–3.12 + ffmpeg (the app tries to install them with Homebrew / winget if missing). On CPU the first sentence takes ~30 s (engine loads), later sentences 2–4 s. Models are downloaded on first install: [XTTS‑v2](https://huggingface.co/coqui/XTTS-v2) is under the Coqui Public Model License (**non‑commercial use**). Only clone **your own** voice.

## Build from source

Requirements: Node 20+, Rust (stable), and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/) for your OS.

```bash
npm install
npm run tauri dev      # development
npm run tauri build    # installer for your OS
```

Local data (messages, media, settings) lives in your OS app‑data folder under `com.aiwp.app` and never leaves your computer, except what you send to the AI provider you configured.

## Tech

Tauri 2 · Rust · [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust) · React 19 + TypeScript + Vite · SQLite.

## Contributing

PRs, bug reports, themes and translations are very welcome! Start with [CONTRIBUTING.md](CONTRIBUTING.md), the [roadmap issues](../../issues?q=is%3Aopen+label%3Aroadmap) and [`good first issue`](../../labels/good%20first%20issue). Biggest needs: **UI translations (i18n)**, **voice/video calls**, Linux & signed builds. Questions? Use [Discussions](../../discussions).

## License

[MIT](LICENSE) © mucahitsendinc. Bundled fonts (Pixelify Sans, Rajdhani, JetBrains Mono) are under the SIL Open Font License.
