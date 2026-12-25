# Contributing to AIWP / Katkı Rehberi

**English** · [Türkçe](#türkçe)

Thanks for helping! AIWP is a community project: bug reports, themes, translations, docs and code are all welcome.

## Quick start
```bash
git clone https://github.com/mucahitsendinc/aiwp && cd aiwp
npm install
npm run tauri dev
```
Prerequisites: Node 20+, Rust stable, [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/). See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for a map of the code.

## Ways to contribute
- 🐞 **Bugs** — open an issue with steps, OS and app version (never paste personal chats or tokens).
- 🎨 **Themes** — add a theme in `src/themes.ts` + `src/themes.css` ([guide](docs/THEMES.md)). Great first PR!
- 🌍 **Translations** — copy `src/locales/en.json` to `src/locales/<code>.json`, translate the values (keys are the Turkish source strings), register the language in `src/i18n.ts`. Use `{0}`/`{1}` placeholders as in the source. Backend (Rust) messages and AI prompts are still Turkish.
- ✨ **Features** — pick an issue labelled `help wanted` / `good first issue`, comment that you're on it, then open a PR.

## Before you open a PR
- `npx tsc --noEmit` passes and `cargo check` (in `src-tauri/`) passes. CI runs both on macOS and Windows.
- Keep PRs focused; describe what/why; add a screenshot for UI changes (use fake data!).
- Do not commit secrets, personal chats, phone numbers or database files.
- Voice‑clone features must only ever clone the **user's own** voice.

## Be kind
Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Türkçe
Yardımların için teşekkürler! Hata bildirimi, tema, çeviri, dokümantasyon ve kod katkılarının hepsi değerli.

**Hızlı başlangıç:** yukarıdaki komutlar. Kod haritası için [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Nasıl katkı verebilirsin:** hata bildir (kişisel sohbet/jeton yapıştırma!), tema ekle (`src/themes.ts` + `src/themes.css`, [rehber](docs/THEMES.md)), arayüzü çevir (`src/locales/en.json` dosyasını kopyalayıp değerleri çevir, `src/i18n.ts`'e ekle), `help wanted` / `good first issue` etiketli bir işi al.

**PR öncesi:** `npx tsc --noEmit` ve `cargo check` geçmeli (CI macOS ve Windows'ta çalıştırır); PR'ı küçük tut; arayüz değişikliğinde sahte verili ekran görüntüsü ekle; sır, kişisel sohbet, telefon numarası ya da veritabanı dosyası commit'leme; ses klonu yalnızca **kullanıcının kendi sesi** için olmalı.
