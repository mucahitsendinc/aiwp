//! Arayüzün çağırdığı Tauri komutları.

use crate::ai::{self, AiConfig, ChatMsg, Provider, Running};
use crate::db::{Chat, Msg};
use crate::wa::{AppState, Status};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use whatsapp_rust::prelude::*;
use whatsapp_rust::proto_helpers::MessageExt;
use whatsapp_rust::waproto::protobuf::MessageField;
use whatsapp_rust::waproto::whatsapp as wa;
use whatsapp_rust::wacore::download::MediaType;
use whatsapp_rust::download::DownloadLimits;

type St<'a> = State<'a, Arc<AppState>>;
type R<T> = Result<T, String>;

fn e<E: std::fmt::Display>(x: E) -> String {
    x.to_string()
}

fn jid(s: &str) -> R<Jid> {
    s.parse::<Jid>().map_err(|x| format!("Geçersiz numara/JID '{s}': {x}"))
}

fn now() -> i64 {
    whatsapp_rust::time::now_secs()
}

// ------------------------------------------------------------------ okuma

#[tauri::command]
pub fn get_status(st: St) -> Status {
    st.status.read().unwrap().clone()
}

#[tauri::command]
pub async fn list_chats(st: St<'_>, query: Option<String>, archived: Option<bool>) -> R<Vec<Chat>> {
    Ok(st.db.list_chats(query.as_deref().unwrap_or(""), archived.unwrap_or(false)))
}

#[tauri::command]
pub async fn get_messages(st: St<'_>, chat: String, before_ts: Option<i64>, limit: Option<i64>) -> R<Vec<Msg>> {
    let chat = st.db.canon_chat(&chat);
    Ok(st.db.get_messages(&chat, before_ts, limit.unwrap_or(60)))
}

#[tauri::command]
pub async fn search_messages(st: St<'_>, query: String) -> R<Vec<Msg>> {
    if query.trim().chars().count() < 2 {
        return Ok(vec![]);
    }
    Ok(st.db.search_messages(query.trim(), 300))
}

#[tauri::command]
pub async fn count_from(st: St<'_>, chat: String, id: String) -> R<i64> {
    Ok(st.db.count_from(&chat, &id))
}

#[tauri::command]
pub fn my_jid(st: St) -> String {
    st.me.read().unwrap().clone()
}

// ------------------------------------------------------------------ gönderme

fn store_sent(app: &AppHandle, st: &AppState, chat: &str, id: &str, m: &wa::Message) {
    let p = crate::wa::parse_message(m);
    let msg = Msg {
        chat: chat.into(),
        id: id.into(),
        sender: st.me.read().unwrap().clone(),
        from_me: true,
        ts: now(),
        kind: p.kind,
        text: p.text,
        quoted_id: p.quoted_id,
        quoted_text: p.quoted_text,
        quoted_sender: p.quoted_sender,
        status: 1,
        ..Default::default()
    };
    st.db.insert_message(&msg, &m.encode_to_vec(), false);
    let _ = app.emit("wa://message", &msg);
    let _ = app.emit("wa://chat-updated", serde_json::json!({ "chat": chat }));
}

/// Alıntılanan mesaj için ContextInfo üretir.
fn quote_ctx(st: &AppState, chat: &str, quote_id: &str) -> Option<Box<wa::ContextInfo>> {
    let qm = st.db.get_message(chat, quote_id)?;
    let raw = st.db.get_raw(chat, quote_id)?;
    let orig = wa::Message::decode_from_slice(&raw).ok()?;
    let mut ci = wa::ContextInfo::default();
    ci.stanza_id = Some(quote_id.to_string());
    ci.participant = Some(if qm.from_me { st.me.read().unwrap().clone() } else { qm.sender.clone() });
    ci.quoted_message = MessageField::from_box(orig.prepare_for_quote());
    Some(Box::new(ci))
}

#[tauri::command]
pub async fn send_text(app: AppHandle, st: St<'_>, chat: String, text: String, quote_id: Option<String>, mentions: Option<Vec<String>>) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    let mut m = wa::Message::default();
    let mentions = mentions.unwrap_or_default();
    let qc = quote_id.as_deref().filter(|q| !q.is_empty()).and_then(|q| quote_ctx(&st, &chat, q));
    if qc.is_some() || !mentions.is_empty() {
        let mut ext = wa::message::ExtendedTextMessage::default();
        ext.text = Some(text);
        let mut ci = qc.map(|b| *b).unwrap_or_default();
        ci.mentioned_jid = mentions;
        ext.context_info = MessageField::some(ci);
        m.extended_text_message = MessageField::some(ext);
    } else {
        m.conversation = Some(text);
    }
    let res = client.send_message(to, m.clone()).await.map_err(e)?;
    store_sent(&app, &st, &chat, res.message_id.as_ref(), &m);
    Ok(())
}

fn classify(path: &std::path::Path, as_sticker: bool) -> (&'static str, String) {
    let mime = mime_guess::from_path(path).first_or_octet_stream().to_string();
    let kind = if as_sticker || mime == "image/webp" {
        "sticker"
    } else if mime.starts_with("image/") {
        "image"
    } else if mime.starts_with("video/") {
        "video"
    } else if mime.starts_with("audio/") {
        "audio"
    } else {
        "document"
    };
    (kind, mime)
}

/// Dosya gönderir. `as_sticker` true ise (veya dosya .webp ise) çıkartma olarak gider.
/// `voice` true ise ses dosyası sesli mesaj (ptt) olarak gider.
#[tauri::command]
pub async fn send_file(
    app: AppHandle,
    st: St<'_>,
    chat: String,
    path: String,
    caption: Option<String>,
    as_sticker: Option<bool>,
    voice: Option<bool>,
    quote_id: Option<String>,
) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    let p = std::path::PathBuf::from(&path);
    let mut data = tokio::fs::read(&p).await.map_err(|x| format!("Dosya okunamadı: {x}"))?;
    if data.len() > 100 * 1024 * 1024 {
        return Err("Dosya 100 MB sınırını aşıyor".into());
    }
    let (kind, mut mime) = classify(&p, as_sticker.unwrap_or(false));
    // Sesli mesaj: WhatsApp ogg/opus ister; süre ve dalga biçimi de eklenir (yoksa telefonda çalmayabilir)
    let mut voice_meta: Option<(u32, Vec<u8>)> = None;
    if voice.unwrap_or(false) && kind == "audio" {
        let tmp = st.data_dir.join("tmp");
        let _ = tokio::fs::create_dir_all(&tmp).await;
        let out = tmp.join(format!("ptt-{}.ogg", now_ms()));
        let ok = pcmd("ffmpeg").args(["-y", "-i"]).arg(&p).args(["-vn", "-c:a", "libopus", "-b:a", "32k", "-ar", "48000", "-ac", "1", "-application", "voip"]).arg(&out)
            .output().await.map(|o| o.status.success()).unwrap_or(false);
        if ok {
            if let Ok(d) = tokio::fs::read(&out).await { data = d; mime = "audio/ogg; codecs=opus".to_string(); }
            let dur = pcmd("ffprobe").args(["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0"]).arg(&out).output().await.ok()
                .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<f64>().ok()).map(|x| x.ceil() as u32).unwrap_or(0);
            let pcm = pcmd("ffmpeg").args(["-v", "error", "-i"]).arg(&out).args(["-f", "s16le", "-ac", "1", "-ar", "8000", "-"]).output().await.ok().map(|o| o.stdout).unwrap_or_default();
            let samples: Vec<i16> = pcm.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
            let mut wf = vec![0u8; 64];
            if !samples.is_empty() {
                let per = (samples.len() / 64).max(1);
                let peaks: Vec<f32> = (0..64).map(|i| samples.iter().skip(i * per).take(per).map(|s| (*s as i32).unsigned_abs() as f32).fold(0.0, f32::max)).collect();
                let mx = peaks.iter().cloned().fold(1.0, f32::max);
                for (i, v) in peaks.iter().enumerate() { wf[i] = ((v / mx) * 100.0) as u8; }
            }
            voice_meta = Some((dur, wf));
            let _ = tokio::fs::remove_file(&out).await;
        }
    }
    let ci = quote_id.as_deref().filter(|q| !q.is_empty()).and_then(|q| quote_ctx(&st, &chat, q));
    let caption = caption.filter(|c| !c.trim().is_empty());
    let fname = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();

    use whatsapp_rust::media as mm;
    let mt = match kind {
        "image" => MediaType::Image,
        "video" => MediaType::Video,
        "audio" => MediaType::Audio,
        "sticker" => MediaType::Sticker,
        _ => MediaType::Document,
    };
    // WhatsApp ara sıra 429 (rate-overlimit) döner; kısa beklemelerle birkaç kez yeniden dene.
    let mut up = None;
    let mut last_err = String::new();
    for (i, wait) in [0u64, 2, 5, 10].into_iter().enumerate() {
        if wait > 0 { tokio::time::sleep(std::time::Duration::from_secs(wait)).await; }
        match client.upload(data.clone(), mt, Default::default()).await {
            Ok(u) => { up = Some(u); break; }
            Err(er) => {
                last_err = er.to_string();
                if !(last_err.contains("429") || last_err.contains("rate-overlimit")) || i == 3 { break; }
            }
        }
    }
    let up = up.ok_or_else(|| if last_err.contains("429") || last_err.contains("rate-overlimit") { "WhatsApp kısa süreliğine yükleme sınırı koydu (çok hızlı gönderildi). Birkaç saniye sonra tekrar dene.".to_string() } else { last_err.clone() })?;

    let m = match kind {
        "image" => {
            let mut o = mm::ImageOptions::default().with_mimetype(mime);
            if let Some(c) = caption { o = o.with_caption(c); }
            if let Some(c) = ci { o = o.with_context_info(c); }
            mm::image_message(up, o)
        }
        "video" => {
            let mut o = mm::VideoOptions::default().with_mimetype(mime);
            if let Some(c) = caption { o = o.with_caption(c); }
            if let Some(c) = ci { o = o.with_context_info(c); }
            mm::video_message(up, o)
        }
        "audio" => {
            let mut o = mm::AudioOptions::default().with_mimetype(mime).with_ptt(voice.unwrap_or(false));
            if let Some((d, w)) = voice_meta.take() { o.duration_seconds = Some(d); o.waveform = Some(w); }
            if let Some(c) = ci { o = o.with_context_info(c); }
            mm::audio_message(up, o)
        }
        "sticker" => {
            let mut s = wa::message::StickerMessage::default();
            s.url = Some(up.url);
            s.direct_path = Some(up.direct_path);
            s.media_key = Some(up.media_key.to_vec());
            s.file_sha256 = Some(up.file_sha256.to_vec());
            s.file_enc_sha256 = Some(up.file_enc_sha256.to_vec());
            s.file_length = Some(up.file_length);
            s.media_key_timestamp = Some(up.media_key_timestamp);
            s.mimetype = Some("image/webp".into());
            s.width = Some(512);
            s.height = Some(512);
            if let Some(c) = ci { s.context_info = MessageField::some(*c); }
            let mut m = wa::Message::default();
            m.sticker_message = MessageField::some(s);
            m
        }
        _ => {
            let mut o = mm::DocumentOptions::default().with_mimetype(mime).with_file_name(fname.clone()).with_title(fname);
            if let Some(c) = caption { o = o.with_caption(c); }
            if let Some(c) = ci { o = o.with_context_info(c); }
            mm::document_message(up, o)
        }
    };
    let res = client.send_message(to, m.clone()).await.map_err(e)?;
    store_sent(&app, &st, &chat, res.message_id.as_ref(), &m);
    // Gönderilen medyayı yerel yol olarak sakla ki tekrar indirmek gerekmesin.
    st.db.set_media_path(&chat, res.message_id.as_ref(), &path);
    Ok(())
}

#[tauri::command]
pub async fn mark_read(st: St<'_>, chat: String) -> R<()> {
    st.db.mark_read(&chat);
    let Ok(client) = st.client() else { return Ok(()) };
    let to = jid(&chat)?;
    // Okunmamış gelen mesajlardan sonuncuları okundu say (en çok 50).
    let msgs: Vec<Msg> = st.db.get_messages(&chat, None, 50).into_iter().filter(|m| !m.from_me).collect();
    if msgs.is_empty() {
        return Ok(());
    }
    // Grup mesajlarında gönderen bazında gruplanır.
    let mut by_sender: std::collections::BTreeMap<String, Vec<String>> = Default::default();
    for m in msgs {
        by_sender.entry(m.sender).or_default().push(m.id);
    }
    for (sender, ids) in by_sender {
        let sj = if chat.ends_with("@g.us") { sender.parse::<Jid>().ok() } else { None };
        let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
        let _ = client.mark_as_read(&to, sj.as_ref(), &refs).await;
    }
    let _ = client.chat_actions().mark_chat_as_read(&to, true, None).await;
    Ok(())
}

#[tauri::command]
pub async fn react(app: AppHandle, st: St<'_>, chat: String, id: String, emoji: String) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    let m = st.db.get_message(&chat, &id).ok_or("Mesaj bulunamadı")?;
    let sender = jid(&m.sender).ok();
    let mid = whatsapp_rust::MessageId::new(&id).map_err(e)?;
    let mref = whatsapp_rust::MessageRef::new(&to, mid, sender.as_ref(), m.from_me).map_err(e)?;
    client.send_reaction(&mref, &emoji).await.map_err(e)?;
    let me = st.me.read().unwrap().clone();
    st.db.set_reaction(&chat, &id, &me, &emoji);
    let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": id}));
    Ok(())
}

#[tauri::command]
pub async fn revoke_message(app: AppHandle, st: St<'_>, chat: String, id: String) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    let m = st.db.get_message(&chat, &id).ok_or("Mesaj bulunamadı")?;
    let sender = jid(&m.sender).ok();
    let mid = whatsapp_rust::MessageId::new(&id).map_err(e)?;
    let mref = whatsapp_rust::MessageRef::new(&to, mid, sender.as_ref(), m.from_me).map_err(e)?;
    client.revoke_message(&mref).await.map_err(e)?;
    st.db.set_deleted(&chat, &id);
    let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": id}));
    let _ = app.emit("wa://chat-updated", serde_json::json!({"chat": chat}));
    Ok(())
}

#[tauri::command]
pub async fn edit_message(app: AppHandle, st: St<'_>, chat: String, id: String, text: String) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    let text = text.trim().to_string();
    if text.is_empty() { return Err("Boş mesaj".into()); }
    let m = st.db.get_message(&chat, &id).ok_or("Mesaj bulunamadı")?;
    if !m.from_me { return Err("Yalnızca kendi mesajını düzenleyebilirsin".into()); }
    let mid = whatsapp_rust::MessageId::new(&id).map_err(e)?;
    let mref = whatsapp_rust::MessageRef::new(&to, mid, None, true).map_err(e)?;
    let mut content = wa::Message::default();
    content.conversation = Some(text.clone());
    client.edit_message(whatsapp_rust::EditRequest::new(mref, content)).await.map_err(e)?;
    st.db.edit_text(&chat, &id, &text);
    let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": id}));
    let _ = app.emit("wa://chat-updated", serde_json::json!({"chat": chat}));
    Ok(())
}

#[tauri::command]
pub async fn star_message(app: AppHandle, st: St<'_>, chat: String, id: String, starred: bool) -> R<()> {
    let to = jid(&chat)?;
    let m = st.db.get_message(&chat, &id).ok_or("Mesaj bulunamadı")?;
    st.db.set_flag(&chat, &id, 2, starred);
    if let Ok(client) = st.client() {
        let sender = jid(&m.sender).ok();
        if let Ok(mid) = whatsapp_rust::MessageId::new(&id) {
            if let Ok(mref) = whatsapp_rust::MessageRef::new(&to, mid, sender.as_ref(), m.from_me) {
                let ca = client.chat_actions();
                let _ = if starred { ca.star_message(&mref).await } else { ca.unstar_message(&mref).await };
            }
        }
    }
    let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": id}));
    Ok(())
}

/// Mesajı sohbette sabitle (yalnızca bu cihazda; WhatsApp'a bildirilmez).
#[tauri::command]
pub fn pin_message(app: AppHandle, st: St<'_>, chat: String, id: String, pinned: bool) -> R<()> {
    st.db.set_flag(&chat, &id, 4, pinned);
    let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": id}));
    Ok(())
}

#[tauri::command]
pub fn pinned_messages(st: St<'_>, chat: String) -> Vec<Msg> { st.db.pinned_messages(&chat) }

#[tauri::command]
pub async fn starred_messages(st: St<'_>) -> R<Vec<Msg>> { Ok(st.db.starred_messages(500)) }

#[tauri::command]
pub async fn create_group(st: St<'_>, subject: String, participants: Vec<String>) -> R<String> {
    use whatsapp_rust::wacore::iq::groups::{GroupCreateOptions, GroupParticipantOptions};
    let client = st.client()?;
    let subject = subject.trim().to_string();
    if subject.is_empty() { return Err("Grup adı boş olamaz".into()); }
    let mut parts = vec![];
    for p in participants {
        let j = jid(&p)?;
        parts.push(GroupParticipantOptions::builder().jid(j).build());
    }
    let opts = GroupCreateOptions::builder().subject(subject).participants(parts).build();
    let res = client.groups().create_group(opts).await.map_err(e)?;
    Ok(res.metadata.id.to_string())
}

#[tauri::command]
pub async fn group_invite_link(st: St<'_>, jid: String, reset: bool) -> R<String> {
    let client = st.client()?;
    let code = client.groups().get_invite_link(self::jid(&jid)?, reset).await.map_err(e)?;
    Ok(if code.starts_with("http") { code } else { format!("https://chat.whatsapp.com/{code}") })
}

#[tauri::command]
pub async fn group_set_option(st: St<'_>, jid: String, option: String, value: i64) -> R<()> {
    let client = st.client()?;
    let g = self::jid(&jid)?;
    let gr = client.groups();
    match option.as_str() {
        "locked" => gr.set_locked(g, value != 0).await,
        "announce" => gr.set_announce(g, value != 0).await,
        "ephemeral" => gr.set_ephemeral(g, value.max(0) as u32).await,
        _ => return Err("Bilinmeyen ayar".into()),
    }.map_err(e)
}

#[tauri::command]
pub async fn send_typing(st: St<'_>, chat: String, typing: bool) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    let cs = client.chatstate();
    if typing { cs.send_composing(&to).await } else { cs.send_paused(&to).await }.map_err(e)
}

#[tauri::command]
pub async fn pin_chat(st: St<'_>, chat: String, pinned: bool) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    st.db.upsert_chat_meta(&chat, None, None, Some(pinned), None, None, None);
    if pinned { client.chat_actions().pin_chat(&to).await } else { client.chat_actions().unpin_chat(&to).await }.map_err(e)
}

#[tauri::command]
pub async fn archive_chat(st: St<'_>, chat: String, archived: bool) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    st.db.upsert_chat_meta(&chat, None, None, None, Some(archived), None, None);
    if archived { client.chat_actions().archive_chat(&to, None).await } else { client.chat_actions().unarchive_chat(&to, None).await }.map_err(e)
}

// ------------------------------------------------------------------ medya

/// Mesajın medyasını indirir/çözer, dosyaya yazar ve yolunu döndürür.
#[tauri::command]
pub async fn download_media(st: St<'_>, chat: String, id: String) -> R<String> {
    if let Some(m) = st.db.get_message(&chat, &id) {
        if !m.media_path.is_empty() && std::path::Path::new(&m.media_path).exists() {
            return Ok(m.media_path);
        }
    }
    let client = st.client()?;
    let raw = st.db.get_raw(&chat, &id).ok_or("Mesaj bulunamadı")?;
    let msg = wa::Message::decode_from_slice(&raw).map_err(e)?;
    let base = msg.get_base_message();
    let lim = DownloadLimits::default();
    let (data, mime) = if let Some(x) = base.image_message.as_option() {
        (client.download(x, lim).await.map_err(e)?, x.mimetype.clone())
    } else if let Some(x) = base.video_message.as_option() {
        (client.download(x, lim).await.map_err(e)?, x.mimetype.clone())
    } else if let Some(x) = base.audio_message.as_option() {
        (client.download(x, lim).await.map_err(e)?, x.mimetype.clone())
    } else if let Some(x) = base.document_message.as_option() {
        (client.download(x, lim).await.map_err(e)?, x.mimetype.clone())
    } else if let Some(x) = base.sticker_message.as_option() {
        (client.download(x, lim).await.map_err(e)?, x.mimetype.clone())
    } else {
        return Err("Bu mesajda indirilebilir medya yok".into());
    };
    let mime = mime.unwrap_or_default();
    let ext = base
        .document_message
        .as_option()
        .and_then(|d| d.file_name.as_deref())
        .and_then(|n| std::path::Path::new(n).extension())
        .map(|x| x.to_string_lossy().to_string())
        .or_else(|| mime_guess::get_mime_extensions_str(mime.split(';').next().unwrap_or("")).and_then(|v| v.first().map(|s| s.to_string())))
        .unwrap_or_else(|| "bin".into());
    let dir = st.data_dir.join("media");
    tokio::fs::create_dir_all(&dir).await.map_err(e)?;
    let safe: String = id.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let path = dir.join(format!("{safe}.{ext}"));
    tokio::fs::write(&path, data).await.map_err(e)?;
    let p = path.to_string_lossy().to_string();
    st.db.set_media_path(&chat, &id, &p);
    Ok(p)
}

// ------------------------------------------------------------------ hesap

#[tauri::command]
pub async fn refresh_qr(app: AppHandle, st: St<'_>) -> R<()> {
    let client = st.client()?;
    crate::wa::set_status(&app, Status::Starting);
    client.reconnect_immediately().await;
    Ok(())
}

#[tauri::command]
pub async fn logout(app: AppHandle, st: St<'_>) -> R<()> {
    let client = st.client()?;
    let _ = client.logout().await;
    crate::wa::set_status(&app, Status::LoggedOut);
    Ok(())
}

// ------------------------------------------------------------------ AI

fn load_cfg(st: &AppState) -> AiConfig {
    st.db
        .get_setting("ai_config")
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub fn ai_get_config(st: St) -> AiConfig {
    load_cfg(&st)
}

#[tauri::command]
pub fn ai_set_config(st: St, config: AiConfig) {
    st.db.set_setting("ai_config", &serde_json::to_string(&config).unwrap_or_default());
}

#[tauri::command]
pub async fn ai_detect_cli() -> Vec<Provider> {
    ai::detect_cli().await
}

/// `req` kimliğiyle akış başlatır; parçalar `ai://chunk` olayıyla gelir.
/// `provider_id` boşsa etkin sağlayıcı kullanılır.
#[tauri::command]
pub async fn ai_run(
    app: AppHandle,
    st: St<'_>,
    running: State<'_, Running>,
    req: String,
    provider_id: Option<String>,
    system: Option<String>,
    messages: Vec<ChatMsg>,
) -> R<String> {
    let cfg = load_cfg(&st);
    let id = provider_id.filter(|s| !s.is_empty()).unwrap_or(cfg.active.clone());
    let p = cfg
        .providers
        .into_iter()
        .find(|p| p.id == id)
        .ok_or("AI sağlayıcısı seçilmedi. Ayarlar → Yapay zekâ bölümünden ekleyin.")?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    running.0.lock().unwrap().insert(req.clone(), tx);
    let fut = ai::run(app, req.clone(), p, system.unwrap_or_default(), messages);
    let out = tokio::select! {
        r = fut => r,
        _ = rx => Err("İptal edildi".to_string()),
    };
    running.0.lock().unwrap().remove(&req);
    out
}

#[tauri::command]
pub fn ai_cancel(running: State<'_, Running>, req: String) {
    if let Some(tx) = running.0.lock().unwrap().remove(&req) {
        let _ = tx.send(());
    }
}

// ------------------------------------------------------------------ çıkartma kütüphanesi

fn sticker_dir(st: &AppState) -> std::path::PathBuf {
    st.data_dir.join("stickers")
}

#[tauri::command]
pub async fn list_stickers(st: St<'_>) -> R<Vec<String>> {
    let dir = sticker_dir(&st);
    let mut v = vec![];
    if let Ok(mut rd) = tokio::fs::read_dir(&dir).await {
        while let Ok(Some(ent)) = rd.next_entry().await {
            let t = ent.metadata().await.ok().and_then(|m| m.modified().ok());
            v.push((t, ent.path().to_string_lossy().to_string()));
        }
    }
    v.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(v.into_iter().map(|x| x.1).collect())
}

/// Herhangi bir görseli 512x512 WebP çıkartmaya çevirip kütüphaneye ekler.
#[tauri::command]
pub async fn add_sticker(st: St<'_>, path: String) -> R<String> {
    let dir = sticker_dir(&st);
    tokio::fs::create_dir_all(&dir).await.map_err(e)?;
    let out = dir.join(format!("{}.webp", now_ms()));
    let out2 = out.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let img = image::open(&path).map_err(|x| format!("Görsel açılamadı: {x}"))?;
        // 512x512 şeffaf tuval, görsel oranı korunarak ortalanır.
        let fitted = img.resize(512, 512, image::imageops::FilterType::Lanczos3).to_rgba8();
        let mut canvas = image::RgbaImage::new(512, 512);
        let (x, y) = ((512 - fitted.width()) / 2, (512 - fitted.height()) / 2);
        image::imageops::overlay(&mut canvas, &fitted, x as i64, y as i64);
        canvas.save_with_format(&out2, image::ImageFormat::WebP).map_err(|x| x.to_string())
    })
    .await
    .map_err(e)??;
    Ok(out.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn delete_sticker(st: St<'_>, path: String) -> R<()> {
    let p = std::path::PathBuf::from(&path);
    if p.starts_with(sticker_dir(&st)) {
        let _ = tokio::fs::remove_file(p).await;
    }
    Ok(())
}

/// Panodan yapıştırılan veriyi geçici dosyaya yazar (gönderim için).
#[tauri::command]
pub async fn save_temp(st: St<'_>, name: String, data: Vec<u8>) -> R<String> {
    let dir = st.data_dir.join("tmp");
    tokio::fs::create_dir_all(&dir).await.map_err(e)?;
    let safe: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_').collect();
    let p = dir.join(format!("{}-{}", now_ms(), safe));
    tokio::fs::write(&p, data).await.map_err(e)?;
    Ok(p.to_string_lossy().to_string())
}

fn now_ms() -> i64 {
    whatsapp_rust::time::now_millis()
}

// ------------------------------------------------------------------ kişiler / profil fotoğrafı

#[derive(serde::Serialize)]
pub struct PersonOut {
    pub name: String,
    pub phone: String,
    pub saved: bool,
}

/// JID listesi için kayıtlı ad + telefon bilgisi döndürür. LID adreslerinin telefon
/// numarası bilinmiyorsa sunucudan sorulur.
#[tauri::command]
pub async fn resolve_people(app: AppHandle, st: St<'_>, jids: Vec<String>) -> R<std::collections::HashMap<String, PersonOut>> {
    let client = st.client().ok();
    let mut learned = false;
    if let Some(client) = &client {
        for j in jids.iter().filter(|j| j.ends_with("@lid")).take(60) {
            let user = crate::wa::user_of(j);
            if st.db.lid_to_pn(user).is_some() {
                continue;
            }
            if let Ok(jj) = j.parse::<Jid>() {
                if let Ok(Some(entry)) = client.get_lid_pn_entry(&jj).await {
                    learned |= st.db.learn_lid(&entry.lid, &entry.phone_number);
                    if st.db.lid_to_pn(user).is_none() {
                        st.db.learn_lid(&entry.lid, &entry.phone_number);
                    }
                }
            }
        }
    }
    if learned {
        let _ = app.emit("wa://chats-changed", ());
    }
    let mut out = std::collections::HashMap::new();
    for j in jids {
        if let Some(p) = st.db.contact_info(&j) {
            out.insert(j, PersonOut { name: p.name, phone: p.phone, saved: p.saved });
        }
    }
    Ok(out)
}

/// Sohbetlerde henüz telefonu bilinmeyen LID'leri toplu çözer.
#[tauri::command]
pub async fn resolve_unknown_lids(app: AppHandle, st: St<'_>) -> R<()> {
    let jids = st.db.unresolved_lids();
    if jids.is_empty() {
        return Ok(());
    }
    resolve_people(app, st, jids).await.map(|_| ())
}

pub fn avatar_path(st: &AppState, jid: &str) -> std::path::PathBuf {
    let safe: String = jid.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
    st.data_dir.join("avatars").join(format!("{safe}.jpg"))
}

/// Profil fotoğrafını (önizleme) indirip önbelleğe alır. Yoksa boş string döner.
/// Bulunamayanlar 0 baytlık dosyayla 3 gün, bulunanlar 14 gün önbelleklenir.
#[tauri::command]
pub async fn profile_pic(st: St<'_>, jid: String) -> R<String> {
    let p = avatar_path(&st, &jid);
    if let Ok(md) = tokio::fs::metadata(&p).await {
        let age = md.modified().ok().and_then(|t| t.elapsed().ok()).map(|d| d.as_secs()).unwrap_or(u64::MAX);
        let ttl = if md.len() == 0 { 3 * 86400 } else { 14 * 86400 };
        if age < ttl {
            return Ok(if md.len() == 0 { String::new() } else { p.to_string_lossy().to_string() });
        }
    }
    // WhatsApp çok hızlı arka arkaya profil sorgusunu 429 ile reddeder: aynı anda en fazla 2 sorgu, 429'da 60 sn dinlen.
    static GATE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    static COOL: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
    if COOL.load(std::sync::atomic::Ordering::Relaxed) > now() { return Ok(String::new()); }
    let _permit = GATE.acquire().await.map_err(e)?;
    if COOL.load(std::sync::atomic::Ordering::Relaxed) > now() { return Ok(String::new()); }
    let client = st.client()?;
    let j = jid.parse::<Jid>().map_err(e)?;
    if let Some(d) = p.parent() {
        let _ = tokio::fs::create_dir_all(d).await;
    }
    if jid.ends_with("@newsletter") {
        let md = client.newsletter().get_metadata(&j).await.map_err(e)?;
        return Ok(save_channel_pic(&p, md.picture_url.as_deref().or(md.preview_url.as_deref())).await);
    }
    use whatsapp_rust::{ProfilePictureRequest, ProfilePictureTarget, ProfilePictureType};
    let target = if jid.ends_with("@g.us") { ProfilePictureTarget::Group(&j) } else { ProfilePictureTarget::Contact(&j) };
    let outcome = client
        .pictures()
        .lookup(ProfilePictureRequest::new(target, ProfilePictureType::Preview))
        .await;
    let found = match outcome {
        Ok(o) => o.into_found(),
        Err(err) => {
            let m = err.to_string();
            if m.contains("429") || m.contains("rate-overlimit") { COOL.store(now() + 60, std::sync::atomic::Ordering::Relaxed); return Ok(String::new()); }
            return Err(e(err));
        }
    };
    let Some(pic) = found else {
        let _ = tokio::fs::write(&p, b"").await;
        return Ok(String::new());
    };
    let bytes = reqwest::get(&pic.url).await.map_err(e)?.bytes().await.map_err(e)?;
    if bytes.is_empty() {
        let _ = tokio::fs::write(&p, b"").await;
        return Ok(String::new());
    }
    tokio::fs::write(&p, &bytes).await.map_err(e)?;
    Ok(p.to_string_lossy().to_string())
}

// ------------------------------------------------------------------ sohbet işlemleri

#[tauri::command]
pub fn list_labels(st: St) -> Vec<crate::db::Label> {
    st.db.list_labels()
}

#[tauri::command]
pub fn set_favorite(st: St, chat: String, favorite: bool) {
    st.db.set_favorite(&chat, favorite);
}

#[tauri::command]
pub async fn mark_unread(app: AppHandle, st: St<'_>, chat: String) -> R<()> {
    st.db.upsert_chat_meta(&chat, None, Some(1), None, None, None, None);
    let _ = app.emit("wa://chats-changed", ());
    if let Ok(client) = st.client() {
        let to = jid(&chat)?;
        let _ = client.chat_actions().mark_chat_as_read(&to, false, None).await;
    }
    Ok(())
}

/// `until_ms`: 0 sesi kaldırır, -1 süresiz, aksi halde bitiş zamanı (ms).
#[tauri::command]
pub async fn mute_chat(app: AppHandle, st: St<'_>, chat: String, until_ms: i64) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    let ca = client.chat_actions();
    match until_ms {
        0 => ca.unmute_chat(&to).await,
        x if x < 0 => ca.mute_chat(&to).await,
        x => ca.mute_chat_until(&to, x).await,
    }
    .map_err(e)?;
    st.db.upsert_chat_meta(&chat, None, None, None, None, Some(until_ms), None);
    let _ = app.emit("wa://chats-changed", ());
    Ok(())
}

#[tauri::command]
pub async fn block_chat(st: St<'_>, chat: String, blocked: bool) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    if blocked { client.blocking().block(&to).await } else { client.blocking().unblock(&to).await }.map_err(e)
}

#[tauri::command]
pub async fn clear_chat(app: AppHandle, st: St<'_>, chat: String) -> R<()> {
    if let Ok(client) = st.client() {
        let to = jid(&chat)?;
        #[allow(deprecated)]
        let _ = client.chat_actions().clear_chat(&to, false, false, None).await;
    }
    st.db.clear_chat(&chat);
    let _ = app.emit("wa://chats-changed", ());
    Ok(())
}

#[tauri::command]
pub async fn delete_chat(app: AppHandle, st: St<'_>, chat: String) -> R<()> {
    if let Ok(client) = st.client() {
        let to = jid(&chat)?;
        let _ = client.chat_actions().delete_chat(&to, false, None).await;
    }
    st.db.delete_chat(&chat);
    let _ = app.emit("wa://chats-changed", ());
    Ok(())
}

/// Sohbeti düz metin olarak dışa aktarır.
#[tauri::command]
pub async fn export_chat(st: St<'_>, chat: String, path: String, title: String) -> R<usize> {
    let msgs = st.db.get_messages(&chat, None, 1_000_000);
    let mut out = format!("{title} ile WhatsApp sohbeti\n\n");
    for m in &msgs {
        let who = if m.from_me { "Sen".to_string() } else if !m.sender_name.is_empty() { m.sender_name.clone() } else { m.sender.split('@').next().unwrap_or("").to_string() };
        let body = if m.deleted { "<silindi>".to_string() } else if m.text.is_empty() { format!("<{}>", m.kind) } else { m.text.clone() };
        let t = chrono_like(m.ts);
        out.push_str(&format!("[{t}] {who}: {body}\n"));
    }
    tokio::fs::write(&path, out).await.map_err(e)?;
    Ok(msgs.len())
}

fn chrono_like(ts: i64) -> String {
    use chrono::TimeZone;
    chrono::Local.timestamp_opt(ts, 0).single().map(|d| d.format("%d.%m.%Y %H:%M").to_string()).unwrap_or_default()
}

#[tauri::command]
pub fn delete_message_local(app: AppHandle, st: St, chat: String, id: String) {
    st.db.delete_message(&chat, &id);
    let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": id}));
    let _ = app.emit("wa://chats-changed", ());
}

/// Mesajı başka bir sohbete iletir (medya dahil, ham mesaj olduğu gibi gönderilir).
#[tauri::command]
pub async fn forward_message(app: AppHandle, st: St<'_>, chat: String, id: String, to_chat: String) -> R<()> {
    let client = st.client()?;
    let raw = st.db.get_raw(&chat, &id).ok_or("Mesaj bulunamadı")?;
    let mut m = wa::Message::decode_from_slice(&raw).map_err(e)?;
    // Alıntı bilgisi iletilirken taşınmaz.
    if let Some(ext) = m.extended_text_message.as_option() {
        let mut ext = ext.clone();
        ext.context_info = MessageField::none();
        m.extended_text_message = MessageField::some(ext);
    }
    let to = jid(&to_chat)?;
    let res = client.send_message(to, m.clone()).await.map_err(e)?;
    store_sent(&app, &st, &to_chat, res.message_id.as_ref(), &m);
    if let Some(mm) = st.db.get_message(&chat, &id) {
        if !mm.media_path.is_empty() {
            st.db.set_media_path(&to_chat, res.message_id.as_ref(), &mm.media_path);
        }
    }
    Ok(())
}

// ------------------------------------------------------------------ telefondan gelen favori çıkartmalar

/// Telefonda favoriye eklenen çıkartmayı indirip yerel kütüphaneye koyar.
pub fn on_favorite_sticker(st: &Arc<AppState>, client: Arc<Client>, hash: String, a: wa::sync_action_value::StickerAction) {
    let st = st.clone();
    tauri::async_runtime::spawn(async move {
        let safe: String = hash.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        if safe.is_empty() {
            return;
        }
        let dir = sticker_dir(&st);
        let path = dir.join(format!("fav-{safe}.webp"));
        if !a.is_favorite.unwrap_or(true) {
            let _ = tokio::fs::remove_file(&path).await;
            return;
        }
        if path.exists() {
            return;
        }
        let mut s = wa::message::StickerMessage::default();
        s.url = a.url.clone();
        s.direct_path = a.direct_path.clone();
        s.media_key = a.media_key.clone();
        s.file_enc_sha256 = a.file_enc_sha256.clone();
        s.file_length = a.file_length;
        s.mimetype = a.mimetype.clone();
        match client.download(&s, DownloadLimits::default()).await {
            Ok(data) => {
                let _ = tokio::fs::create_dir_all(&dir).await;
                let _ = tokio::fs::write(&path, data).await;
            }
            Err(err) => log::warn!("favori çıkartma indirilemedi: {err}"),
        }
    });
}

// ------------------------------------------------------------------ senkron

pub async fn do_resync(client: &Arc<Client>) -> Result<bool, String> {
    use whatsapp_rust::{AppStateResyncMode, WAPatchName};
    let rep = client
        .resync_app_state(
            [
                WAPatchName::CriticalBlock,
                WAPatchName::CriticalUnblockLow,
                WAPatchName::Regular,
                WAPatchName::RegularHigh,
                WAPatchName::RegularLow,
            ],
            AppStateResyncMode::Snapshot,
        )
        .await
        .map_err(e)?;
    Ok(rep.all_synced())
}

/// Rehber adları, etiketler, favoriler ve çıkartmaları telefondan yeniden çeker.
#[tauri::command]
pub async fn resync_app_state(st: St<'_>) -> R<bool> {
    let client = st.client()?;
    do_resync(&client).await
}

/// Yerelde kalmayan daha eski mesajları telefondan ister (cevap geçmiş senkronu olarak gelir).
#[tauri::command]
pub async fn load_older(st: St<'_>, chat: String) -> R<bool> {
    let client = st.client()?;
    let chat = st.db.canon_chat(&chat);
    let to = jid(&chat)?;
    let Some((id, from_me, ts)) = st.db.oldest_message(&chat) else { return Ok(false) };
    client.fetch_message_history(&to, &id, from_me, ts * 1000, 50).await.map_err(e)?;
    Ok(true)
}

/// Telefondan tam geçmiş senkronunu yeniden ister (numara eşlemeleri ve eski mesajlar tamamlanır).
#[tauri::command]
pub async fn request_history(st: St<'_>) -> R<()> {
    let client = st.client()?;
    client.request_full_history_sync(None, None).await.map_err(e)?;
    Ok(())
}

// ------------------------------------------------------------------ gruplar

#[derive(serde::Serialize, Clone)]
pub struct MemberOut {
    pub jid: String,
    pub user: String,
    pub phone: String,
    pub admin: bool,
    pub name: String,
    pub saved: bool,
}

#[derive(serde::Serialize)]
pub struct GroupInfoOut {
    pub subject: String,
    pub description: String,
    pub creation_time: u64,
    pub members: Vec<MemberOut>,
    pub am_admin: bool,
    pub locked: bool,
    pub announce: bool,
    pub ephemeral: u32,
}

fn digest_group(st: &AppState, md: &whatsapp_rust::GroupMetadata) -> GroupInfoOut {
    use whatsapp_rust::wacore::iq::groups::ParticipantType;
    let me = crate::wa::user_of(&st.me.read().unwrap()).to_string();
    let mut members = vec![];
    let mut rows = vec![];
    let mut am_admin = false;
    for p in &md.participants {
        let jid_s = p.jid.to_string();
        let lid = p.lid.as_ref().map(|j| j.to_string()).or_else(|| jid_s.ends_with("@lid").then(|| jid_s.clone()));
        let phone = p.phone_number.as_ref().map(|j| crate::wa::user_of(&j.to_string()).to_string())
            .or_else(|| jid_s.ends_with("@s.whatsapp.net").then(|| crate::wa::user_of(&jid_s).to_string()))
            .unwrap_or_default();
        if let Some(l) = &lid {
            if !phone.is_empty() {
                st.db.learn_lid(crate::wa::user_of(l), &phone);
            }
        }
        let admin = !matches!(p.participant_type, ParticipantType::Member);
        let user = crate::wa::user_of(lid.as_deref().unwrap_or(&jid_s)).to_string();
        if admin && (user == me || phone == me) {
            am_admin = true;
        }
        let info = st.db.contact_info(lid.as_deref().unwrap_or(&jid_s)).or_else(|| (!phone.is_empty()).then(|| st.db.contact_info(&format!("{phone}@s.whatsapp.net"))).flatten());
        let (name, saved) = info.map(|i| (i.name, i.saved)).unwrap_or_default();
        rows.push((user.clone(), jid_s.clone(), phone.clone(), admin));
        members.push(MemberOut { jid: jid_s, user, phone, admin, name, saved });
    }
    st.db.set_group_members(&md.id.to_string(), &rows);
    if let Some(s) = &md.subject {
        st.db.upsert_chat_meta(&md.id.to_string(), Some(s), None, None, None, None, None);
    }
    GroupInfoOut { subject: md.subject.clone().unwrap_or_default(), description: md.description.clone().unwrap_or_default(), creation_time: md.creation_time.unwrap_or(0), members, am_admin, locked: md.is_locked, announce: md.is_announcement, ephemeral: md.ephemeral.as_ref().and_then(|x| x.expiration).unwrap_or(0) }
}

#[tauri::command]
pub async fn group_info(st: St<'_>, jid: String) -> R<GroupInfoOut> {
    let client = st.client()?;
    let g = self::jid(&jid)?;
    let md = client.groups().fetch_metadata(&g).await.map_err(e)?;
    Ok(digest_group(&st, &md))
}

/// Bağlandıktan sonra tüm grupların üyelerini yavaşça çeker (ortak gruplar ve üye adları için).
pub async fn sync_groups(st: Arc<AppState>, client: Arc<Client>) {
    let Ok(list) = client.groups().list_participating().await else { return };
    for g in list {
        if let Ok(md) = client.groups().fetch_metadata(&g.id).await {
            digest_group(&st, &md);
        }
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    }
}

#[derive(serde::Serialize)]
pub struct CommonGroup {
    pub jid: String,
    pub name: String,
    pub members: String,
}

#[tauri::command]
pub fn common_groups(st: St, jid: String) -> Vec<CommonGroup> {
    let user = crate::wa::user_of(&jid).to_string();
    let mut keys = vec![user.clone()];
    if let Some(l) = st.db.pn_to_lid(&user) { keys.push(l); }
    if let Some(p) = st.db.lid_to_pn(&user) { keys.push(p); }
    st.db.groups_of(&keys).into_iter().map(|g| {
        let name = st.db.chat_name(&g);
        CommonGroup { jid: g, name, members: String::new() }
    }).collect()
}

#[tauri::command]
pub async fn group_set_subject(st: St<'_>, jid: String, subject: String) -> R<()> {
    use whatsapp_rust::wacore::iq::groups::GroupSubject;
    let client = st.client()?;
    let s = GroupSubject::new(subject.trim()).map_err(e)?;
    client.groups().set_subject(self::jid(&jid)?, s).await.map_err(e)?;
    st.db.upsert_chat_meta(&jid, Some(subject.trim()), None, None, None, None, None);
    Ok(())
}

#[tauri::command]
pub async fn group_leave(st: St<'_>, jid: String) -> R<()> {
    let client = st.client()?;
    client.groups().leave(self::jid(&jid)?).await.map_err(e)
}

/// action: remove | promote | demote
#[tauri::command]
pub async fn group_participant(st: St<'_>, jid: String, member: String, action: String) -> R<()> {
    let client = st.client()?;
    let g = self::jid(&jid)?;
    let m = [self::jid(&member)?];
    let gr = client.groups();
    match action.as_str() {
        "remove" => gr.remove_participants(g, &m).await.map(|_| ()),
        "promote" => gr.promote_participants(g, &m).await.map(|_| ()),
        "demote" => gr.demote_participants(g, &m).await.map(|_| ()),
        _ => return Err("Bilinmeyen işlem".into()),
    }
    .map_err(e)
}

#[tauri::command]
pub async fn group_set_picture(app: AppHandle, st: St<'_>, jid: String, path: String) -> R<()> {
    let client = st.client()?;
    let data = tokio::fs::read(&path).await.map_err(e)?;
    // Profil resmi JPEG olmalı: herhangi bir görseli 640x640'a sığdırıp JPEG'e çevir.
    let jpg = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let img = image::load_from_memory(&data).map_err(|x| x.to_string())?;
        let img = img.resize_to_fill(640, 640, image::imageops::FilterType::Lanczos3).to_rgb8();
        let mut out = std::io::Cursor::new(vec![]);
        img.write_to(&mut out, image::ImageFormat::Jpeg).map_err(|x| x.to_string())?;
        Ok(out.into_inner())
    }).await.map_err(e)??;
    client.groups().set_profile_picture(self::jid(&jid)?, jpg).await.map_err(e)?;
    let _ = tokio::fs::remove_file(avatar_path(&st, &jid)).await;
    let _ = app.emit("wa://picture", jid);
    Ok(())
}

// ------------------------------------------------------------------ kişi / anket gönder

#[tauri::command]
pub async fn send_contact(app: AppHandle, st: St<'_>, chat: String, name: String, phone: String) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    let digits: String = phone.chars().filter(|c| c.is_ascii_digit()).collect();
    let vcard = format!("BEGIN:VCARD\nVERSION:3.0\nN:;{name};;;\nFN:{name}\nTEL;type=CELL;type=VOICE;waid={digits}:+{digits}\nEND:VCARD");
    let mut cm = wa::message::ContactMessage::default();
    cm.display_name = Some(name);
    cm.vcard = Some(vcard);
    let mut m = wa::Message::default();
    m.contact_message = MessageField::some(cm);
    let res = client.send_message(to, m.clone()).await.map_err(e)?;
    store_sent(&app, &st, &chat, res.message_id.as_ref(), &m);
    Ok(())
}

#[tauri::command]
pub async fn send_poll(app: AppHandle, st: St<'_>, chat: String, question: String, options: Vec<String>, multi: bool) -> R<()> {
    let client = st.client()?;
    let to = jid(&chat)?;
    let sel = if multi { options.len() as u32 } else { 1 };
    let created = client.polls().create(to, &question, &options, sel).await.map_err(e)?;
    let (id, creator, secret) = {
        let r = created.poll_ref().map_err(e)?;
        (r.message().id().as_str().to_string(), created.creator().to_string(), created.secret().as_bytes().to_vec())
    };
    st.db.save_poll(&chat, &id, &creator, &secret, &options, multi);
    let mut text = question.clone();
    for o in &options { text.push_str(&format!("\n○ {o}")); }
    let msg = Msg { chat: chat.clone(), id, sender: st.me.read().unwrap().clone(), from_me: true, ts: now(), kind: "poll".into(), text, status: 1, ..Default::default() };
    st.db.insert_message(&msg, &[], false);
    let _ = app.emit("wa://message", &msg);
    let _ = app.emit("wa://chat-updated", serde_json::json!({ "chat": chat }));
    Ok(())
}

#[derive(serde::Serialize)]
pub struct PollOpt { pub name: String, pub count: usize, pub voters: Vec<String>, pub mine: bool }
#[derive(serde::Serialize)]
pub struct PollState { pub options: Vec<PollOpt>, pub multi: bool, pub voters: usize, pub known: bool }

#[tauri::command]
pub async fn poll_state(st: St<'_>, chat: String, id: String) -> R<PollState> {
    let Some((creator, secret, options, multi, mine)) = st.db.get_poll(&chat, &id) else {
        return Ok(PollState { options: vec![], multi: false, voters: 0, known: false });
    };
    let mine: Vec<String> = mine.split('\n').filter(|s| !s.is_empty()).map(String::from).collect();
    let mut counts: Vec<PollOpt> = options.iter().map(|n| PollOpt { name: n.clone(), count: 0, voters: vec![], mine: mine.contains(n) }).collect();
    if let (Ok(client), Ok(cj)) = (st.client(), creator.parse::<Jid>()) {
        let raw = st.db.poll_votes(&chat, &id);
        let parsed: Vec<(Jid, Vec<u8>, Vec<u8>)> = raw.into_iter().filter_map(|(v, p, iv)| v.parse::<Jid>().ok().map(|j| (j, p, iv))).collect();
        let votes: Vec<(&Jid, whatsapp_rust::PollVoteCiphertext)> = parsed.iter().map(|(j, p, iv)| (j, whatsapp_rust::PollVoteCiphertext { enc_payload: p, enc_iv: iv })).collect();
        let me_pn = st.me.read().unwrap().clone();
        let me_lid = st.me_lid.read().unwrap().clone();
        if let Ok(res) = client.polls().aggregate_votes(&options, &votes, &secret, &id, &cj).await {
            for (i, r) in res.iter().enumerate() {
                for v in &r.voters {
                    let u = v.split(['@', ':']).next().unwrap_or("");
                    let is_me = u == me_pn.split(['@', ':']).next().unwrap_or("") || (!me_lid.is_empty() && u == me_lid);
                    if is_me { continue; }
                    counts[i].count += 1;
                    let mut nm = st.db.contact_info(v).map(|p| p.name).filter(|n| !n.is_empty()).unwrap_or_default();
                    if nm.is_empty() {
                        let ph = if v.contains("@lid") { st.db.lid_to_pn(u).unwrap_or_default() } else { u.to_string() };
                        nm = if ph.is_empty() { "Bilinmeyen".into() } else { format!("+{ph}") };
                    } else if !st.db.contact_info(v).map(|p| p.saved).unwrap_or(false) { nm = format!("~{nm}"); }
                    counts[i].voters.push(nm);
                }
            }
        }
    }
    for o in counts.iter_mut() { if o.mine { o.count += 1; o.voters.insert(0, "Sen".into()); } }
    let voters = counts.iter().map(|o| o.count).sum();
    Ok(PollState { options: counts, multi, voters, known: true })
}

#[tauri::command]
pub async fn poll_vote(app: AppHandle, st: St<'_>, chat: String, id: String, selected: Vec<String>) -> R<()> {
    let client = st.client()?;
    let (creator, secret, _o, _m, _mine) = st.db.get_poll(&chat, &id).ok_or("Bu anketin anahtarı yok (başka cihazdan gelmiş olabilir)")?;
    let cj: Jid = creator.parse().map_err(e)?;
    client.polls().vote_raw(jid(&chat)?, &id, &cj, &secret, &selected).await.map_err(e)?;
    st.db.set_poll_mine(&chat, &id, &selected.join("\n"));
    let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": id}));
    Ok(())
}

/// Daha önce gelen ama indirilmemiş çıkartmaları indirir (geçmiş çıkartmalar için).
#[tauri::command]
pub async fn fetch_old_stickers(st: St<'_>) -> R<usize> {
    let mut n = 0;
    for (chat, id) in st.db.pending_stickers(60) {
        if download_media(st.clone(), chat, id).await.is_ok() { n += 1; }
    }
    Ok(n)
}

#[tauri::command]
pub fn recent_stickers(st: St) -> Vec<String> {
    st.db.recent_sticker_paths(80).into_iter().filter(|p| std::path::Path::new(p).exists()).collect()
}

// ------------------------------------------------------------------ bağlantı önizleme

#[derive(serde::Serialize, Clone)]
pub struct Preview {
    pub url: String,
    pub title: String,
    pub description: String,
    pub image: String,
    pub site: String,
}

fn unescape(s: &str) -> String {
    s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&#x27;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&apos;", "'")
}

fn meta_content(html: &str, keys: &[&str]) -> Option<String> {
    let lower = html.to_lowercase();
    let mut pos = 0;
    while let Some(i) = lower[pos..].find("<meta") {
        let start = pos + i;
        let end = lower[start..].find('>').map(|x| start + x)?;
        let tag = &html[start..end];
        let tl = &lower[start..end];
        for k in keys {
            if tl.contains(&format!("property=\"{k}\"")) || tl.contains(&format!("name=\"{k}\"")) || tl.contains(&format!("property='{k}'")) || tl.contains(&format!("name='{k}'")) {
                if let Some(ci) = tl.find("content=") {
                    let rest = &tag[ci + 8..];
                    let q = rest.chars().next()?;
                    if q == '"' || q == '\'' {
                        if let Some(e) = rest[1..].find(q) {
                            let v = unescape(rest[1..1 + e].trim());
                            if !v.is_empty() { return Some(v); }
                        }
                    }
                }
            }
        }
        pos = end;
    }
    None
}

static PREVIEWS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, Option<Preview>>>> = std::sync::OnceLock::new();

#[tauri::command]
pub async fn link_preview(url: String) -> Option<Preview> {
    let cache = PREVIEWS.get_or_init(Default::default);
    if let Some(v) = cache.lock().unwrap().get(&url) {
        return v.clone();
    }
    let res = async {
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(7)).user_agent("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17 Safari/605.1.15 facebookexternalhit/1.1").build().ok()?;
        let resp = client.get(&url).send().await.ok()?;
        let final_url = resp.url().clone();
        if !resp.headers().get("content-type")?.to_str().ok()?.contains("html") { return None; }
        let bytes = resp.bytes().await.ok()?;
        let html = String::from_utf8_lossy(&bytes[..bytes.len().min(600_000)]).to_string();
        let title = meta_content(&html, &["og:title", "twitter:title"]).or_else(|| {
            let l = html.to_lowercase();
            let s = l.find("<title")?; let s = l[s..].find('>')? + s + 1; let e = l[s..].find("</title>")? + s;
            Some(unescape(html[s..e].trim()))
        })?;
        let description = meta_content(&html, &["og:description", "twitter:description", "description"]).unwrap_or_default();
        let image = meta_content(&html, &["og:image", "twitter:image"]).and_then(|i| final_url.join(&i).ok()).map(|u| u.to_string()).unwrap_or_default();
        let site = meta_content(&html, &["og:site_name"]).unwrap_or_else(|| final_url.host_str().unwrap_or("").to_string());
        Some(Preview { url: url.clone(), title, description, image, site })
    }.await;
    cache.lock().unwrap().insert(url, res.clone());
    res
}

#[tauri::command]
pub fn set_urgency(app: AppHandle, st: St, chat: String, score: i64, reason: String) {
    st.db.set_urgency(&chat, score.clamp(0, 100), &reason);
    let _ = app.emit("wa://chats-changed", ());
}

/// Kendi profil fotoğrafını değiştirir (JPEG'e çevirip yükler).
#[tauri::command]
pub async fn set_my_picture(app: AppHandle, st: St<'_>, path: String) -> R<()> {
    let client = st.client()?;
    let data = tokio::fs::read(&path).await.map_err(e)?;
    let jpg = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let img = image::load_from_memory(&data).map_err(|x| x.to_string())?;
        let img = img.resize_to_fill(640, 640, image::imageops::FilterType::Lanczos3).to_rgb8();
        let mut out = std::io::Cursor::new(vec![]);
        img.write_to(&mut out, image::ImageFormat::Jpeg).map_err(|x| x.to_string())?;
        Ok(out.into_inner())
    }).await.map_err(e)??;
    client.profile().set_profile_picture(jpg).await.map_err(e)?;
    let me = st.me.read().unwrap().clone();
    let _ = tokio::fs::remove_file(avatar_path(&st, &me)).await;
    let _ = app.emit("wa://picture", me);
    Ok(())
}

#[derive(serde::Serialize)]
pub struct ReceiptRow { pub name: String, pub delivered: i64, pub read: i64 }

/// Grup mesajında kim iletildi/okudu bilgisi (yalnızca bu uygulama açıkken gelen makbuzlar bilinir).
#[tauri::command]
pub async fn message_receipts(st: St<'_>, chat: String, id: String) -> R<Vec<ReceiptRow>> {
    let chat = st.db.canon_chat(&chat);
    let me = [crate::wa::user_of(&st.me.read().unwrap()).to_string(), st.me_lid.read().unwrap().clone()];
    let mut rows: Vec<ReceiptRow> = st.db.receipt_details(&chat, &id, &me).into_iter().map(|(u, d, r)| {
        let jid = format!("{u}@s.whatsapp.net");
        ReceiptRow { name: crate::wa::label_of(&st, &jid), delivered: d, read: r }
    }).collect();
    rows.sort_by(|a, b| b.read.cmp(&a.read).then(b.delivered.cmp(&a.delivered)).then(a.name.cmp(&b.name)));
    Ok(rows)
}

/// AI sohbetine eklenen belgeden düz metin çıkarır (metin/kod, docx/xlsx/pptx, pdf için sistemdeki pdftotext).
#[tauri::command]
pub async fn read_doc_text(path: String) -> R<String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        use std::io::Read;
        let ext = std::path::Path::new(&path).extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        let mut text = match ext.as_str() {
            "docx" | "pptx" | "xlsx" | "odt" => {
                let f = std::fs::File::open(&path).map_err(|e| e.to_string())?;
                let mut z = zip::ZipArchive::new(f).map_err(|e| e.to_string())?;
                let mut names: Vec<String> = (0..z.len()).filter_map(|i| z.by_index(i).ok().map(|f| f.name().to_string()))
                    .filter(|n| n.ends_with(".xml") && (n.starts_with("word/document") || n.starts_with("ppt/slides/slide") || n.starts_with("xl/sharedStrings") || n == "content.xml")).collect();
                names.sort();
                let mut out = String::new();
                for n in names {
                    let mut xml = String::new();
                    if let Ok(mut f) = z.by_name(&n) { let _ = f.read_to_string(&mut xml); }
                    // etiketleri at; paragraf/satır/hücre sonlarını satır sonu yap
                    let xml = xml.replace("</w:p>", "\n").replace("</a:p>", "\n").replace("</si>", "\n").replace("<w:tab/>", "\t");
                    let mut in_tag = false;
                    for ch in xml.chars() { match ch { '<' => in_tag = true, '>' => in_tag = false, c if !in_tag => out.push(c), _ => {} } }
                    out.push('\n');
                }
                out.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'")
            }
            "pdf" => {
                let o = std::process::Command::new("pdftotext").args(["-layout", &path, "-"]).output()
                    .map_err(|_| "PDF okumak için bilgisayarda 'pdftotext' (poppler) kurulu olmalı; şimdilik PDF'i metne çevirip ekleyebilirsin.".to_string())?;
                String::from_utf8_lossy(&o.stdout).to_string()
            }
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "mp4" | "mov" | "zip" | "rar" | "7z" | "exe" | "dmg" => return Err("Bu dosya türünün metni okunamıyor.".into()),
            _ => {
                let b = std::fs::read(&path).map_err(|e| e.to_string())?;
                String::from_utf8_lossy(&b[..b.len().min(400_000)]).to_string()
            }
        };
        if text.chars().count() > 60_000 { text = text.chars().take(60_000).collect::<String>() + "\n…(kısaltıldı)"; }
        Ok(text)
    }).await.map_err(|e| e.to_string())?
}

/// Sohbette küçük görünen resimler için önbellekli küçük önizleme üretir (orijinali çözmek yavaş ve bellek yiyor).
#[tauri::command]
pub async fn thumb(st: St<'_>, path: String, size: Option<u32>) -> R<String> {
    use sha2::{Digest, Sha256};
    let size = size.unwrap_or(480).clamp(64, 1024);
    let src = std::path::PathBuf::from(&path);
    let meta = std::fs::metadata(&src).map_err(|e| e.to_string())?;
    let mt = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let key = hex_of(&Sha256::digest(format!("{path}|{mt}|{size}").as_bytes()));
    let dir = st.data_dir.join("thumbs");
    let out = dir.join(format!("{}.jpg", &key[..32]));
    if out.exists() { return Ok(out.to_string_lossy().into_owned()); }
    let out2 = out.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let img = image::open(&src).map_err(|e| e.to_string())?;
        if img.width() <= size && img.height() <= size && meta.len() < 200_000 { return Err("küçük".into()); }
        let th = img.thumbnail(size, size).to_rgb8();
        th.save_with_format(&out2, image::ImageFormat::Jpeg).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())??;
    Ok(out.to_string_lossy().into_owned())
}

fn hex_of(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

#[derive(serde::Serialize)]
pub struct FileStat { pub path: String, pub name: String, pub size: u64 }

#[tauri::command]
pub fn file_stats(paths: Vec<String>) -> Vec<FileStat> {
    paths.into_iter().map(|p| {
        let size = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        let name = std::path::Path::new(&p).file_name().and_then(|n| n.to_str()).unwrap_or(&p).to_string();
        FileStat { path: p, name, size }
    }).collect()
}

#[tauri::command]
pub async fn copy_file(src: String, dst: String) -> R<()> {
    tokio::fs::copy(&src, &dst).await.map(|_| ()).map_err(e)
}

/// Medyayı İndirilenler / Masaüstü / Belgeler / Resimler klasörüne kopyalar; aynı ad varsa " (1)" ekler. Yeni yolu döndürür.
#[tauri::command]
pub async fn save_media(app: AppHandle, src: String, place: String, name: String) -> R<String> {
    use tauri::Manager;
    let pa = app.path();
    let dir = match place.as_str() {
        "downloads" => pa.download_dir(),
        "desktop" => pa.desktop_dir(),
        "documents" => pa.document_dir(),
        "pictures" => pa.picture_dir(),
        _ => return Err("Geçersiz klasör".into()),
    }.map_err(e)?;
    let clean: String = name.chars().map(|c| if r#"/\:*?"<>|"#.contains(c) || c.is_control() { '_' } else { c }).collect();
    let clean = if clean.trim().is_empty() { "AIWP".to_string() } else { clean.trim().chars().take(120).collect() };
    let path = std::path::Path::new(&clean);
    let stem = path.file_stem().and_then(|x| x.to_str()).unwrap_or("AIWP").to_string();
    let ext = path.extension().and_then(|x| x.to_str()).map(|x| format!(".{x}")).unwrap_or_default();
    let mut dst = dir.join(&clean);
    let mut n = 1;
    while dst.exists() { dst = dir.join(format!("{stem} ({n}){ext}")); n += 1; }
    tokio::fs::copy(&src, &dst).await.map_err(e)?;
    Ok(dst.to_string_lossy().to_string())
}

// ------------------------------------------------------------------ Gizlilik ve engellenenler

use whatsapp_rust::privacy_settings::{PrivacyCategory as PC, PrivacyValue as PV};
fn pcat(c: &str) -> Option<PC> {
    Some(match c { "last" => PC::Last, "online" => PC::Online, "profile" => PC::Profile, "status" => PC::Status, "groupadd" => PC::GroupAdd, "readreceipts" => PC::ReadReceipts, "calladd" => PC::CallAdd, _ => return None })
}
fn pval(v: &str) -> Option<PV> {
    Some(match v { "all" => PV::All, "contacts" => PV::Contacts, "none" => PV::None, "contact_blacklist" => PV::ContactBlacklist, "match_last_seen" => PV::MatchLastSeen, "known" => PV::Known, _ => return None })
}

#[derive(serde::Serialize)]
pub struct PrivacyItem { pub category: String, pub value: String }

#[tauri::command]
pub async fn privacy_get(st: St<'_>) -> R<Vec<PrivacyItem>> {
    let client = st.client().map_err(e)?;
    let r = client.fetch_privacy_settings().await.map_err(e)?;
    let mut out = vec![];
    for c in ["last", "online", "profile", "status", "groupadd", "readreceipts", "calladd"] {
        if let Some(cat) = pcat(c) {
            if let Some(v) = r.get_value(&cat) { out.push(PrivacyItem { category: c.into(), value: v.as_str().to_string() }); }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn privacy_set(st: St<'_>, category: String, value: String) -> R<()> {
    let client = st.client().map_err(e)?;
    let cat = pcat(&category).ok_or("Geçersiz ayar")?;
    let val = pval(&value).ok_or("Geçersiz değer")?;
    if !cat.is_valid_value(&val) { return Err("Bu ayar için geçersiz değer".into()); }
    client.set_privacy_setting(cat, val).await.map(|_| ()).map_err(e)
}

#[derive(serde::Serialize)]
pub struct BlockedOut { pub jid: String, pub name: String }

#[tauri::command]
pub async fn blocklist(st: St<'_>) -> R<Vec<BlockedOut>> {
    let client = st.client().map_err(e)?;
    let l = client.blocking().get_blocklist().await.map_err(e)?;
    Ok(l.into_iter().map(|b| { let jid = b.jid.to_string(); BlockedOut { name: crate::wa::label_of(&st, &jid), jid } }).collect())
}

// ------------------------------------------------------------------ Güncellemeler: durumlar ve kanallar

#[derive(serde::Serialize)]
pub struct StatusGroup { pub sender: String, pub name: String, pub last_ts: i64, pub count: i64 }

#[tauri::command]
pub fn list_statuses(st: St) -> Vec<StatusGroup> {
    let since = now() - 24 * 3600;
    st.db.status_groups(since).into_iter().map(|(sender, last_ts, count)| StatusGroup { name: crate::wa::label_of(&st, &sender), sender, last_ts, count }).collect()
}

#[tauri::command]
pub async fn get_statuses(st: St<'_>, sender: String) -> R<Vec<Msg>> {
    Ok(st.db.status_items(&sender, now() - 24 * 3600))
}

#[derive(serde::Serialize)]
pub struct Channel { pub jid: String, pub name: String, pub subscribers: u64, pub verified: bool, pub last_ts: i64, pub last_preview: String, pub unread: i64 }

#[tauri::command]
pub async fn list_channels(st: St<'_>) -> R<Vec<Channel>> {
    let client = st.client()?;
    let list = client.newsletter().list_subscribed().await.map_err(e)?;
    let http = reqwest::Client::builder().timeout(std::time::Duration::from_secs(10)).build().ok();
    let mut out = vec![];
    for n in list {
        let jid = n.jid.to_string();
        st.db.upsert_channel(&jid, &n.name);
        let p = avatar_path(&st, &jid);
        let fresh = std::fs::metadata(&p).map(|m| m.len() > 0).unwrap_or(false);
        if !fresh {
            if let (Some(url), Some(h)) = (n.picture_url.as_ref().or(n.preview_url.as_ref()), http.as_ref()) {
                if let Ok(r) = h.get(url).send().await { if let Ok(b) = r.bytes().await { if !b.is_empty() { let _ = std::fs::create_dir_all(p.parent().unwrap()); let _ = std::fs::write(&p, &b); } } }
            }
        }
        let (last_ts, last_preview, unread) = st.db.channel_info(&jid);
        out.push(Channel { jid, name: n.name.clone(), subscribers: n.subscriber_count, verified: format!("{:?}", n.verification).to_lowercase().contains("verified"), last_ts, last_preview, unread });
    }
    out.sort_by(|a, b| b.last_ts.cmp(&a.last_ts));
    Ok(out)
}

/// Kanalın son mesajlarını sunucudan çekip yerel kayda ekler.
#[tauri::command]
pub async fn load_channel(app: AppHandle, st: St<'_>, chat: String) -> R<usize> {
    let client = st.client()?;
    let j = jid(&chat)?;
    let msgs = client.newsletter().get_messages(j, 40, None).await.map_err(e)?;
    let mut n = 0;
    for m in msgs {
        let Some(body) = m.message.as_ref() else { continue };
        let id = m.message_id.as_ref().map(|i| i.as_str().to_string()).unwrap_or_else(|| m.server_id.to_string());
        crate::wa::ingest(&app, &st, &chat, &chat, false, m.timestamp as i64, &id, "", body, false);
        n += 1;
    }
    st.db.mark_read(&chat);
    let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": ""}));
    Ok(n)
}

#[tauri::command]
pub fn my_lid(st: St) -> String { st.me_lid.read().unwrap().clone() }

async fn save_channel_pic(p: &std::path::Path, url: Option<&str>) -> String {
    let Some(url) = url else { let _ = tokio::fs::write(p, b"").await; return String::new() };
    match reqwest::get(url).await {
        Ok(r) => match r.bytes().await {
            Ok(b) if !b.is_empty() => { let _ = tokio::fs::write(p, &b).await; p.to_string_lossy().to_string() }
            _ => { let _ = tokio::fs::write(p, b"").await; String::new() }
        },
        Err(_) => String::new(),
    }
}

#[derive(serde::Serialize)]
pub struct ChannelMeta { pub subscribers: u64, pub description: String, pub pic: String }

#[tauri::command]
pub async fn channel_meta(st: St<'_>, jid: String) -> R<ChannelMeta> {
    let client = st.client()?;
    let j = jid.parse::<Jid>().map_err(e)?;
    let md = client.newsletter().get_metadata(&j).await.map_err(e)?;
    let p = avatar_path(&st, &jid);
    let have = std::fs::metadata(&p).map(|m| m.len() > 0).unwrap_or(false);
    let pic = if have { p.to_string_lossy().to_string() } else { if let Some(d) = p.parent() { let _ = tokio::fs::create_dir_all(d).await; } save_channel_pic(&p, md.picture_url.as_deref().or(md.preview_url.as_deref())).await };
    Ok(ChannelMeta { subscribers: md.subscriber_count, description: md.description.unwrap_or_default(), pic })
}

fn status_recipients(st: &AppState) -> Vec<Jid> {
    st.db.saved_contact_jids().into_iter().filter_map(|j| j.parse::<Jid>().ok()).collect()
}

fn record_own_status(app: &AppHandle, st: &AppState, id: &str, kind: &str, text: &str) {
    let msg = Msg { chat: "status@broadcast".into(), id: id.into(), sender: st.me.read().unwrap().clone(), from_me: true, ts: now(), kind: kind.into(), text: text.into(), status: 1, ..Default::default() };
    st.db.insert_message(&msg, &[], false);
    let _ = app.emit("wa://status", ());
}

#[tauri::command]
pub async fn post_status_text(app: AppHandle, st: St<'_>, text: String, color: u32) -> R<()> {
    let client = st.client()?;
    let rec = status_recipients(&st);
    if rec.is_empty() { return Err("Durumu görecek kayıtlı kişi bulunamadı".into()); }
    let r = client.status().send_text(&text, color, Default::default(), &rec, Default::default()).await.map_err(e)?;
    record_own_status(&app, &st, r.message_id.as_str(), "text", &text);
    Ok(())
}

#[tauri::command]
pub async fn post_status_image(app: AppHandle, st: St<'_>, path: String, caption: String) -> R<()> {
    let client = st.client()?;
    let rec = status_recipients(&st);
    if rec.is_empty() { return Err("Durumu görecek kayıtlı kişi bulunamadı".into()); }
    let data = tokio::fs::read(&path).await.map_err(e)?;
    let d2 = data.clone();
    let thumb = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let img = image::load_from_memory(&d2).map_err(|x| x.to_string())?;
        let t = img.thumbnail(100, 100).to_rgb8();
        let mut out = std::io::Cursor::new(vec![]);
        t.write_to(&mut out, image::ImageFormat::Jpeg).map_err(|x| x.to_string())?;
        Ok(out.into_inner())
    }).await.map_err(e)??;
    let up = client.upload(data, MediaType::Image, Default::default()).await.map_err(e)?;
    let cap = if caption.trim().is_empty() { None } else { Some(caption.as_str()) };
    let r = client.status().send_image(up, thumb, cap, &rec, Default::default()).await.map_err(e)?;
    record_own_status(&app, &st, r.message_id.as_str(), "image", &caption);
    // Kendi durumumuzu görüntülemek için dosyayı da sakla.
    st.db.set_media_path("status@broadcast", r.message_id.as_str(), &path);
    Ok(())
}

/// Dosyayı data: URL olarak döner (tuval kirlenmeden piksellerine erişmek için).
#[tauri::command]
pub async fn read_data_url(path: String) -> R<String> {
    use base64::Engine;
    let p = std::path::PathBuf::from(&path);
    let data = tokio::fs::read(&p).await.map_err(e)?;
    let mime = mime_guess::from_path(&p).first_or_octet_stream().to_string();
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(data)))
}

// ------------------------------------------------------------------ çıkartma favorileri

fn sticker_fav_name(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let h = Sha256::digest(data);
    let hex: String = h.iter().take(12).map(|b| format!("{b:02x}")).collect();
    format!("fav-{hex}.webp")
}

#[derive(serde::Serialize)]
pub struct StickerItems { pub favorites: Vec<String>, pub recent: Vec<String> }

/// Favoriler (kütüphane) ve son kullanılanlar; favori olan çıkartma "son kullanılanlar"da tekrarlanmaz.
#[tauri::command]
pub async fn sticker_items(st: St<'_>) -> R<StickerItems> {
    let favorites = list_stickers(st.clone()).await?;
    let dir = sticker_dir(&st);
    let mut recent = vec![];
    for p in st.db.recent_sticker_paths(120) {
        let pb = std::path::Path::new(&p);
        if !pb.exists() { continue; }
        if let Ok(data) = tokio::fs::read(pb).await {
            if dir.join(sticker_fav_name(&data)).exists() { continue; }
        }
        recent.push(p);
    }
    Ok(StickerItems { favorites, recent })
}

/// Bir çıkartmayı olduğu gibi favorilere ekler (zaten ekliyse bir şey yapmaz). Yeni favorinin yolunu döner.
#[tauri::command]
pub async fn favorite_sticker(st: St<'_>, path: String) -> R<String> {
    let data = tokio::fs::read(&path).await.map_err(e)?;
    let dir = sticker_dir(&st);
    tokio::fs::create_dir_all(&dir).await.map_err(e)?;
    let out = dir.join(sticker_fav_name(&data));
    if !out.exists() { tokio::fs::write(&out, data).await.map_err(e)?; }
    Ok(out.to_string_lossy().to_string())
}

// ------------------------------------------------------------------ MCP ayarları

#[derive(serde::Serialize)]
pub struct McpStatus { pub enabled: bool, pub running: bool, pub port: u16, pub token: String, pub url: String, pub send: bool, pub command: String }

fn mcp_info(st: &AppState) -> McpStatus {
    let port = crate::mcp::running_port().unwrap_or(crate::mcp::DEFAULT_PORT);
    let token = crate::mcp::token(st);
    let url = format!("http://127.0.0.1:{port}/mcp");
    McpStatus { enabled: crate::mcp::enabled(st), running: crate::mcp::running_port().is_some(), port, command: format!("claude mcp add --transport http aiwp {url} --header \"Authorization: Bearer {token}\""), token, url, send: crate::mcp::send_allowed(st) }
}

#[tauri::command]
pub fn mcp_status(st: St) -> McpStatus { mcp_info(&st) }

#[tauri::command]
pub async fn mcp_set(app: AppHandle, st: St<'_>, enabled: bool, send: bool) -> R<McpStatus> {
    st.db.set_setting("mcp_send", if send { "1" } else { "0" });
    st.db.set_setting("mcp_enabled", if enabled { "1" } else { "0" });
    if enabled { crate::mcp::start(app, st.inner().clone()).await?; } else { crate::mcp::stop(); }
    Ok(mcp_info(&st))
}

#[tauri::command]
pub fn mcp_regen(st: St) -> McpStatus { crate::mcp::regen_token(&st); mcp_info(&st) }

/// AI sohbetinin kullandığı yalnızca-okuma araçları (mesaj göndermez, okundu işaretlemez).
#[tauri::command]
pub async fn ai_tool(app: AppHandle, st: St<'_>, name: String, args: serde_json::Value) -> R<String> {
    if !["list_chats", "get_unread", "read_messages", "search_messages", "whatsapp_status"].contains(&name.as_str()) {
        return Err(format!("Bu araç AI sohbetinde kullanılamaz: {name}"));
    }
    let mut args = args;
    if let Some(o) = args.as_object_mut() { o.remove("mark_read"); }
    crate::mcp::call(&app, st.inner(), &name, &args).await
}

/// Dosyayı sistemin varsayılan uygulamasıyla açar (yalnızca uygulamanın medya/geçici klasörleri).
#[tauri::command]
pub fn open_file(app: AppHandle, st: St, path: String) -> R<()> {
    use tauri_plugin_opener::OpenerExt;
    let p = std::path::Path::new(&path).canonicalize().map_err(e)?;
    let root = st.data_dir.canonicalize().map_err(e)?;
    if !p.starts_with(&root) { return Err("Bu konumdaki dosya açılamaz".into()); }
    app.opener().open_path(p.to_string_lossy().to_string(), None::<&str>).map_err(e)
}

// ------------------------------------------------------------------ yerel ses klonu (XTTS) + yerel Whisper

const SYNTH_PY: &str = include_str!("tts/synth.py");
const STT_PY: &str = include_str!("tts/stt.py");
const WARM_PY: &str = include_str!("tts/warm.py");
const SERVER_PY: &str = include_str!("tts/server.py");

type TtsProc = (tokio::process::Child, tokio::process::ChildStdin, tokio::io::BufReader<tokio::process::ChildStdout>);
static TTS_PROC: tokio::sync::Mutex<Option<TtsProc>> = tokio::sync::Mutex::const_new(None);

/// Alt süreç başlatır; Windows'ta konsol penceresi açılmasın.
fn pcmd<S: AsRef<std::ffi::OsStr>>(program: S) -> tokio::process::Command {
    #[allow(unused_mut)]
    let mut c = tokio::process::Command::new(program);
    #[cfg(windows)] { c.creation_flags(0x0800_0000); }
    c
}

async fn tool_ok(program: &str, args: &[&str]) -> bool {
    pcmd(program).args(args).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().await.map(|s| s.success()).unwrap_or(false)
}

/// Python 3.10-3.12 bulur: (program, ön argümanlar)
async fn find_python() -> Option<(String, Vec<String>)> {
    #[cfg(windows)]
    for v in ["-3.11", "-3.12", "-3.10"] {
        if tool_ok("py", &[v, "--version"]).await { return Some(("py".into(), vec![v.into()])); }
    }
    #[cfg(not(windows))]
    for p in ["/opt/homebrew/bin/python3.11", "/opt/homebrew/bin/python3.12", "/opt/homebrew/bin/python3.10", "/usr/local/bin/python3.11", "/usr/local/bin/python3.12", "python3.11", "python3.12", "python3.10"] {
        if tool_ok(p, &["--version"]).await { return Some((p.into(), vec![])); }
    }
    None
}

fn tts_dir(st: &AppState) -> std::path::PathBuf { st.data_dir.join("tts") }
fn tts_py(st: &AppState) -> std::path::PathBuf {
    if cfg!(windows) { tts_dir(st).join("venv").join("Scripts").join("python.exe") } else { tts_dir(st).join("venv/bin/python") }
}
fn xtts_lang(name: &str) -> Option<&'static str> {
    Some(match name {
        "İngilizce" => "en", "Almanca" => "de", "Fransızca" => "fr", "İspanyolca" => "es", "İtalyanca" => "it", "Rusça" => "ru", "Arapça" => "ar",
        "Çince" => "zh-cn", "Japonca" => "ja", "Korece" => "ko", "Portekizce" => "pt", "Hollandaca" => "nl", "Lehçe" => "pl", _ => return None,
    })
}

#[derive(serde::Serialize)]
pub struct TtsStatus { installed: bool, voice: bool, installing: bool, voice_path: String }

static TTS_INSTALLING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[tauri::command]
pub fn tts_status(st: St) -> TtsStatus {
    TtsStatus { installed: tts_dir(&st).join("ready").exists(), voice: tts_dir(&st).join("voice.wav").exists(), installing: TTS_INSTALLING.load(std::sync::atomic::Ordering::SeqCst), voice_path: tts_dir(&st).join("voice.wav").to_string_lossy().to_string() }
}

#[tauri::command]
pub async fn tts_install(app: AppHandle, st: St<'_>) -> R<()> {
    use std::sync::atomic::Ordering;
    use tokio::io::{AsyncBufReadExt, BufReader};
    if TTS_INSTALLING.swap(true, Ordering::SeqCst) { return Err("Kurulum zaten sürüyor".into()); }
    let dir = tts_dir(&st);
    let res: Result<(), String> = async {
        tokio::fs::create_dir_all(&dir).await.map_err(e)?;
        tokio::fs::write(dir.join("synth.py"), SYNTH_PY).await.map_err(e)?;
        tokio::fs::write(dir.join("stt.py"), STT_PY).await.map_err(e)?;
        tokio::fs::write(dir.join("warm.py"), WARM_PY).await.map_err(e)?;
        tokio::fs::write(dir.join("server.py"), SERVER_PY).await.map_err(e)?;
        // Eksik araçları otomatik kurmayı dene (macOS: Homebrew, Windows: winget)
        if !tool_ok("ffmpeg", &["-version"]).await {
            let _ = app.emit("tts://log", "▶ ffmpeg kuruluyor");
            if cfg!(windows) { let _ = pcmd("winget").args(["install", "--id", "Gyan.FFmpeg", "-e", "--accept-source-agreements", "--accept-package-agreements"]).status().await; }
            else { let _ = pcmd("/opt/homebrew/bin/brew").args(["install", "ffmpeg"]).status().await; }
            if !tool_ok("ffmpeg", &["-version"]).await { return Err("ffmpeg bulunamadı. Kurup uygulamayı yeniden başlat (macOS: brew install ffmpeg · Windows: winget install Gyan.FFmpeg)".into()); }
        }
        let mut pyfound = find_python().await;
        if pyfound.is_none() {
            let _ = app.emit("tts://log", "▶ Python 3.11 kuruluyor");
            if cfg!(windows) { let _ = pcmd("winget").args(["install", "--id", "Python.Python.3.11", "-e", "--accept-source-agreements", "--accept-package-agreements"]).status().await; }
            else { let _ = pcmd("/opt/homebrew/bin/brew").args(["install", "python@3.11"]).status().await; }
            pyfound = find_python().await;
        }
        let (py, py_pre) = pyfound.ok_or("Python 3.10-3.12 bulunamadı. Kurup uygulamayı yeniden başlat (macOS: brew install python@3.11 · Windows: winget install Python.Python.3.11)")?;
        let venv_py = tts_py(&st);
        let steps: Vec<(String, Vec<String>)> = vec![
            ("Python ortamı hazırlanıyor".into(), py_pre.iter().cloned().chain(["-m".to_string(), "venv".to_string(), dir.join("venv").to_string_lossy().to_string()]).fold(vec![py], |mut v, x| { v.push(x); v })),
            ("Paketler indiriliyor (birkaç dakika sürebilir)".into(), vec![venv_py.to_string_lossy().into(), "-m".into(), "pip".into(), "install".into(), "--upgrade".into(), "pip".into(), "torch==2.5.1".into(), "torchaudio==2.5.1".into(), "coqui-tts".into(), "faster-whisper".into(), "transformers<4.50".into()]),
            ("Modeller indiriliyor".into(), vec![venv_py.to_string_lossy().into(), dir.join("warm.py").to_string_lossy().into()]),
        ];
        for (title, args) in steps {
            let _ = app.emit("tts://log", format!("▶ {title}"));
            let mut cmd = pcmd(&args[0]);
            cmd.args(&args[1..]).env("COQUI_TOS_AGREED", "1").env("PYTHONUNBUFFERED", "1").stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
            let mut child = cmd.spawn().map_err(e)?;
            let (so, se) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
            let a1 = app.clone(); let a2 = app.clone();
            let t1 = tokio::spawn(async move { let mut l = BufReader::new(so).lines(); while let Ok(Some(x)) = l.next_line().await { let _ = a1.emit("tts://log", x); } });
            let t2 = tokio::spawn(async move { let mut l = BufReader::new(se).split(b'\r'); while let Ok(Some(x)) = l.next_segment().await { let s = String::from_utf8_lossy(&x).trim().to_string(); if !s.is_empty() { let _ = a2.emit("tts://log", s.chars().take(160).collect::<String>()); } } });
            let status = child.wait().await.map_err(e)?;
            let _ = tokio::join!(t1, t2);
            if !status.success() { return Err(format!("Adım başarısız: {title}")); }
        }
        tokio::fs::write(dir.join("ready"), "1").await.map_err(e)?;
        Ok(())
    }.await;
    TTS_INSTALLING.store(false, Ordering::SeqCst);
    match &res { Ok(_) => { let _ = app.emit("tts://log", "✔ Kurulum tamamlandı"); } Err(m) => { let _ = app.emit("tts://log", format!("✖ {m}")); } }
    let _ = app.emit("tts://done", res.is_ok());
    res
}

/// Kaydedilen ses örneğini klonlama referansı olarak saklar (22,05 kHz mono wav).
#[tauri::command]
pub async fn tts_set_voice(st: St<'_>, path: String) -> R<()> {
    let p = std::path::Path::new(&path).canonicalize().map_err(e)?;
    let root = st.data_dir.canonicalize().map_err(e)?;
    if !p.starts_with(&root) { return Err("Geçersiz dosya".into()); }
    let dir = tts_dir(&st);
    tokio::fs::create_dir_all(&dir).await.map_err(e)?;
    let out = dir.join("voice.wav");
    let o = pcmd("ffmpeg").args(["-y", "-i"]).arg(&p).args(["-ac", "1", "-ar", "22050", "-t", "40"]).arg(&out).output().await.map_err(|x| format!("ffmpeg çalıştırılamadı: {x}"))?;
    if !o.status.success() { return Err("Ses dosyası dönüştürülemedi".into()); }
    Ok(())
}

/// Metni kullanıcının klonlanmış sesiyle seslendirir; WhatsApp sesli mesajı için ogg/opus yolu döner.
#[tauri::command]
pub async fn tts_speak(st: St<'_>, text: String, lang: String) -> R<String> {
    let code = xtts_lang(&lang).ok_or_else(|| format!("{lang} dili ses klonu tarafından desteklenmiyor"))?;
    let dir = tts_dir(&st);
    if !dir.join("ready").exists() { return Err("Ses klonu kurulu değil (Ayarlar > Ses klonu)".into()); }
    let voice = dir.join("voice.wav");
    if !voice.exists() { return Err("Önce Ayarlar'dan sesini kaydet".into()); }
    let tmp = st.data_dir.join("tmp");
    tokio::fs::create_dir_all(&tmp).await.map_err(e)?;
    let id = now_ms();
    let wav = tmp.join(format!("tts-{id}.wav"));
    let ogg = tmp.join(format!("tts-{id}.ogg"));
    tokio::fs::write(dir.join("server.py"), SERVER_PY).await.map_err(e)?;
    {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
        let mut g = TTS_PROC.lock().await;
        if let Some((ch, _, _)) = g.as_mut() { if ch.try_wait().map(|x| x.is_some()).unwrap_or(true) { *g = None; } }
        if g.is_none() {
            let mut ch = pcmd(tts_py(&st)).arg(dir.join("server.py")).env("COQUI_TOS_AGREED", "1")
                .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).kill_on_drop(true).spawn().map_err(e)?;
            let sin = ch.stdin.take().ok_or("stdin")?;
            let mut sout = tokio::io::BufReader::new(ch.stdout.take().ok_or("stdout")?);
            let mut line = String::new();
            loop {
                line.clear();
                if sout.read_line(&mut line).await.map_err(e)? == 0 { return Err("Ses motoru başlatılamadı".into()); }
                if line.trim() == "READY" { break; }
            }
            *g = Some((ch, sin, sout));
        }
        let (_, sin, sout) = g.as_mut().unwrap();
        let req = serde_json::json!({"text": text, "lang": code, "ref": voice.to_string_lossy(), "out": wav.to_string_lossy()});
        sin.write_all(format!("{req}\n").as_bytes()).await.map_err(e)?;
        sin.flush().await.map_err(e)?;
        let mut line = String::new();
        let n = sout.read_line(&mut line).await.map_err(e)?;
        if n == 0 { *g = None; return Err("Ses motoru kapandı, tekrar dene".into()); }
        if !line.starts_with("OK") { return Err(format!("Seslendirme hatası: {}", line.trim())); }
    }
    let c = pcmd("ffmpeg").args(["-y", "-i"]).arg(&wav).args(["-c:a", "libopus", "-b:a", "32k", "-ar", "48000", "-ac", "1"]).arg(&ogg).output().await.map_err(e)?;
    let _ = tokio::fs::remove_file(&wav).await;
    if !c.status.success() { return Err("Ses dönüştürülemedi (ffmpeg)".into()); }
    Ok(ogg.to_string_lossy().to_string())
}

/// Yerel Whisper ile yazıya çevirir.
async fn local_stt(st: &AppState, path: &std::path::Path) -> R<String> {
    let dir = tts_dir(st);
    if !dir.join("ready").exists() { return Err("no-local".into()); }
    let o = pcmd(tts_py(st)).arg(dir.join("stt.py")).arg(path).output().await.map_err(e)?;
    if !o.status.success() { return Err(format!("Yerel yazıya çevirme hatası: {}", String::from_utf8_lossy(&o.stderr).lines().last().unwrap_or(""))); }
    let line = String::from_utf8_lossy(&o.stdout).lines().last().unwrap_or("").to_string();
    let v: serde_json::Value = serde_json::from_str(&line).map_err(e)?;
    Ok(v["text"].as_str().unwrap_or("").to_string())
}

/// Sesli mesajı yazıya çevirir (OpenAI uyumlu /audio/transcriptions; Whisper).
#[tauri::command]
pub async fn transcribe_audio(st: St<'_>, path: String) -> R<String> {
    let p = std::path::Path::new(&path).canonicalize().map_err(e)?;
    let root = st.data_dir.canonicalize().map_err(e)?;
    if !p.starts_with(&root) { return Err("Bu dosya çevrilemez".into()); }
    let cfg = load_cfg(&st);
    let has_key = cfg.providers.iter().any(|x| x.kind == "openai" && !x.api_key.is_empty());
    if !has_key {
        return match local_stt(&st, &p).await { Err(m) if m == "no-local" => Err("Sesli mesajı yazıya çevirmek için Ayarlar'dan yerel Ses klonu'nu kur ya da OpenAI API anahtarı ekle".into()), r => r };
    }
    let prov = cfg.providers.iter().find(|x| x.kind == "openai" && x.base_url.contains("api.openai.com") && !x.api_key.is_empty())
        .or_else(|| cfg.providers.iter().find(|x| x.kind == "openai" && x.id == cfg.active && !x.api_key.is_empty()))
        .or_else(|| cfg.providers.iter().find(|x| x.kind == "openai" && !x.api_key.is_empty()))
        .ok_or("Sesli mesajı yazıya çevirmek için Ayarlar'a OpenAI (Whisper) API anahtarı eklemelisin")?;
    let bytes = tokio::fs::read(&p).await.map_err(e)?;
    if bytes.len() > 24_000_000 { return Err("Ses dosyası çok büyük".into()); }
    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "voice.ogg".into());
    let model = st.db.get_setting("stt_model").unwrap_or_else(|| "whisper-1".into());
    let form = reqwest::multipart::Form::new()
        .part("file", reqwest::multipart::Part::bytes(bytes).file_name(name))
        .text("model", model)
        .text("response_format", "text");
    let base = if prov.base_url.trim().is_empty() { "https://api.openai.com/v1".to_string() } else { prov.base_url.trim_end_matches('/').to_string() };
    let resp = reqwest::Client::builder().timeout(std::time::Duration::from_secs(120)).build().map_err(e)?
        .post(format!("{base}/audio/transcriptions")).bearer_auth(&prov.api_key).multipart(form).send().await.map_err(e)?;
    let status = resp.status();
    let body = resp.text().await.map_err(e)?;
    if !status.is_success() { return Err(format!("Yazıya çevirme hatası ({status}): {}", body.chars().take(200).collect::<String>())); }
    Ok(body.trim().to_string())
}

// ------------------------------------------------------------------ kişi notu (persona)

#[tauri::command]
pub fn persona_get(st: St, jid: String) -> String {
    st.db.get_setting(&format!("persona:{}", st.db.canon_chat(&jid))).unwrap_or_default()
}

#[tauri::command]
pub fn persona_set(st: St, jid: String, text: String) {
    st.db.set_setting(&format!("persona:{}", st.db.canon_chat(&jid)), text.trim());
}

/// Kişi notunu otomatik oluşturmak için malzeme: birebir sohbet + kişinin yazdığı gruplardan konuşma parçaları.
#[tauri::command]
pub fn persona_material(st: St, jid: String) -> String {
    let jid = st.db.canon_chat(&jid);
    let line = |m: &Msg, who: &str| -> String {
        let body = if m.text.is_empty() { format!("[{}]", m.kind) } else { m.text.replace('\n', " ") };
        format!("{}: {}", if m.from_me { "Ben" } else { who }, body.chars().take(300).collect::<String>())
    };
    let name = crate::wa::label_of(&st, &jid);
    let name = if name.is_empty() { "Karşı taraf".to_string() } else { name };
    let mut out = String::new();
    let direct: Vec<String> = st.db.get_messages(&jid, None, 80).iter().filter(|m| !m.deleted).map(|m| line(m, &name)).collect();
    out.push_str(&format!("### Birebir sohbet ({name})\n{}\n", direct.join("\n")));
    for (gchat, gname) in st.db.groups_of_person(&jid, 3) {
        let who_in_group = |m: &Msg| if m.sender_name.is_empty() { crate::wa::label_of(&st, &m.sender) } else { m.sender_name.clone() };
        let user = jid.split('@').next().unwrap_or("").to_string();
        let msgs = st.db.get_messages(&gchat, None, 60);
        let lines: Vec<String> = msgs.iter().filter(|m| !m.deleted).map(|m| {
            let w = if m.sender.split(['@', ':']).next().unwrap_or("") == user { name.clone() } else { who_in_group(m) };
            line(m, &w)
        }).collect();
        out.push_str(&format!("\n### Grup: {gname}\n{}\n", lines.join("\n")));
    }
    out.chars().take(18000).collect()
}

/// Sohbet açılınca kişinin yazıyor bilgisini almak için varlığına abone olur (hata önemsiz).
#[tauri::command]
pub async fn subscribe_presence(st: St<'_>, chat: String) -> R<()> {
    if chat.ends_with("@g.us") || chat.contains("@newsletter") || chat.starts_with("status@") { return Ok(()); }
    let client = st.client()?;
    let to = jid(&chat)?;
    let _ = client.presence().subscribe(to).await;
    Ok(())
}
