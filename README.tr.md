<div align="center">

# AIWP

**Yapay zekâ destekli, temalı, hızlı masaüstü WhatsApp istemcisi — macOS (Apple Silicon) ve Windows için.**

[English](README.md) · Türkçe

![Ana pencere](docs/screenshots/main-dark.png)

</div>

> ⚠️ **Resmî değildir.** AIWP bağımsız bir projedir; WhatsApp ya da Meta ile bağlantısı yoktur. WhatsApp'a, resmî olmayan [`whatsapp-rust`](https://github.com/oxidezap/whatsapp-rust) kütüphanesiyle *bağlı cihaz* olarak (WhatsApp Web gibi) bağlanır. Resmî olmayan istemciler WhatsApp Kullanım Şartları'na aykırı olabilir ve hesabınızı riske atabilir. Sorumluluk size aittir; önce ikinci bir numarayla denemeniz önerilir.

## Özellikler

**WhatsApp'ın temel her şeyi** — yazı, fotoğraf, video, belge, sesli mesaj, çıkartma (favoriler ve geçmiş), anket (oy verenlerin adlarıyla), tepki, yanıtlama (çift tıkla), iletme, etiketleme (grupta `@` ile kişi seçici), mesajı düzenleme ve yıldızlama, gruplar (oluşturma, davet bağlantısı, yönetici ayarları, kaybolan mesajlar), durumlar ve kanallar, "yazıyor…" göstergesi, mavi tikler, bağlantı önizlemesi, mesaja atlayıp vurgulayan tam metin arama, silinen mesajı saklama, etiketler, arşiv/sabitle/sessize al.

**Yapay zekâ içinde** — kendi sağlayıcını getir: OpenAI, DeepSeek, Claude API, OpenAI uyumlu her ağ geçidi (Ollama, LM Studio…) ya da Claude Code / Codex gibi yerel komut satırı araçları.
- 💬 **AI Sohbet** — mesajlarına soru sor ("en son kim yazdı?", "Ali dün ne istedi?").
- 🧠 **İzleme modu** — okunmamışları aciliyete göre puanlar, küçük bir rozetle AI özeti ve önerilen cevapları sunar.
- ✍️ **AI yazım asistanı** — taslağı düzelt, kısalt, kibar/resmî/samimi yap ya da çevir.
- 🌐 **Ortak dil modu (sohbet başına)** — ortak bir dil seç; gelen mesajların (ve sesli mesajların) altında Türkçesi görünür; sen Türkçe yazarsın, mesaj çevrilip gider ve altına senin metnin eklenir.
- 🎙️ **Kendi sesinle konuş** — isteğe bağlı yerel ses klonu (XTTS + Whisper) ile Türkçe sesli mesaj kaydedersin, seçtiğin dilde **kendi klonlanmış sesinle** karşıya gider. Tamamen bilgisayarında çalışır.
- 🛡️ **Oyalama modu** — meşgulken AI birebir sohbeti nazikçe canlı tutar, asla karar vermez; biri "bot musun?" diye ciddi sorarsa sana devreder.
- 📝 **Kişi notları** — kişi başına sistem istemi gibi not (yazışma tarzından otomatik üretilebilir); öneriler, AI sohbet ve oyalama modunda kullanılır.
- ⏰ Zamanlı mesaj, hatırlatıcı, "yanıt bekleyen" filtresi.
- 🔌 **MCP sunucusu** — Claude Code veya başka bir MCP istemcisi yerel uygulaman üzerinden mesaj okuyup arayıp gönderebilir (jetonlu, yalnızca localhost).

**Diller** — Türkçe ve İngilizce arayüz (otomatik algılanır, *Ayarlar → Görünüm*'den değişir); yeni dil eklemek tek bir JSON dosyası: [CONTRIBUTING](CONTRIBUTING.md).

**Temalar** — Minecraft, Cyberpunk, Synthwave, Matrix, Retro Amber (CRT), Game Boy, Uzay, Dracula, Nord, Sakura ve daha fazlası dahil 16 tema.

| Cyberpunk | Minecraft | Synthwave |
|---|---|---|
| ![](docs/screenshots/theme-cyberpunk.png) | ![](docs/screenshots/theme-minecraft.png) | ![](docs/screenshots/theme-synthwave.png) |
| **Matrix** | **Sakura** | **Nord** |
| ![](docs/screenshots/theme-matrix.png) | ![](docs/screenshots/theme-sakura.png) | ![](docs/screenshots/theme-nord.png) |

## Kurulum

[Releases](../../releases) sayfasından sistemine uygun kurulum dosyasını indir:

- **macOS (Apple Silicon)** — `.dmg`. Uygulama noter onaylı değildir; ilk açılışta sağ tık → *Aç* de ya da `xattr -cr /Applications/AIWP.app` çalıştır.
- **Windows 10/11** — `.msi` / `.exe`. SmartScreen uyarırsa *Ek bilgi → Yine de çalıştır*.

Sonra uygulamayı aç ve *WhatsApp → Ayarlar → Bağlı cihazlar → Cihaz bağla* ile QR kodu okut.

### İsteğe bağlı: ses klonu (kendi sesinle başka dilde konuş)

*Ayarlar → Ses klonu*: **1) Kur** → **2) Sesini eğit** (gösterilen metni ~25 sn oku) → **3) Dene**.
~5 GB disk, Python 3.10–3.12 ve ffmpeg gerekir (eksikse uygulama Homebrew / winget ile kurmayı dener). İşlemcide ilk cümle ~30 sn (motor yüklenir), sonrakiler 2–4 sn sürer. Modeller ilk kurulumda indirilir: [XTTS‑v2](https://huggingface.co/coqui/XTTS-v2) Coqui Public Model License altındadır (**ticari olmayan kullanım**). Yalnızca **kendi** sesini klonla.

## Kaynaktan derleme

Gereksinimler: Node 20+, Rust (stable) ve işletim sistemin için [Tauri 2 ön koşulları](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev      # geliştirme
npm run tauri build    # işletim sistemin için kurulum dosyası
```

Yerel veriler (mesajlar, medya, ayarlar) işletim sisteminin uygulama verisi klasöründe `com.aiwp.app` altında durur; yapılandırdığın AI sağlayıcısına gönderdiklerin dışında bilgisayarından çıkmaz.

## Teknoloji

Tauri 2 · Rust · [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust) · React 19 + TypeScript + Vite · SQLite.

## Katkıda bulun

PR, hata bildirimi, tema ve çeviri katkıları çok değerli! [CONTRIBUTING.md](CONTRIBUTING.md), [yol haritası](../../issues?q=is%3Aopen+label%3Aroadmap) ve [`good first issue`](../../labels/good%20first%20issue) ile başla. En büyük ihtiyaçlar: **arayüz çevirileri (i18n)**, **sesli/görüntülü arama**, Linux ve imzalı derlemeler. Sorular için [Tartışmalar](../../discussions).

## Lisans

[MIT](LICENSE) © mucahitsendinc. Dahil edilen yazı tipleri (Pixelify Sans, Rajdhani, JetBrains Mono) SIL Open Font License altındadır.
