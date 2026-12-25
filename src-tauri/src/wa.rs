//! WhatsApp bağlantı katmanı (whatsapp-rust üzerinde ince bir sarmalayıcı).
//! Oturum SQLite'ta saklanır; ilk açılışta QR, sonrakilerde otomatik bağlanır.
//! Gelen her şey `db.rs` deposuna yazılır ve arayüze olay olarak bildirilir.

use crate::db::{Db, Msg};
use serde::Serialize;
use std::sync::{Arc, RwLock};
use tauri::{AppHandle, Emitter, Manager};
use whatsapp_rust::proto_helpers::MessageExt;
use whatsapp_rust::prelude::*;
use whatsapp_rust::types::presence::ChatActivity as wa_chat_activity;
use whatsapp_rust::waproto::whatsapp as wa;

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Status {
    Starting,
    /// Ekranda gösterilecek QR verisi (periyodik yenilenir).
    Qr { code: String, timeout_secs: u64 },
    Connected,
    Disconnected,
    LoggedOut,
}

pub struct AppState {
    pub db: Arc<Db>,
    pub client: RwLock<Option<Arc<Client>>>,
    pub me: RwLock<String>,
    pub me_lid: RwLock<String>,
    pub status: RwLock<Status>,
    pub data_dir: std::path::PathBuf,
}

impl AppState {
    pub fn client(&self) -> Result<Arc<Client>, String> {
        self.client
            .read()
            .unwrap()
            .clone()
            .ok_or_else(|| "WhatsApp bağlı değil".to_string())
    }
}

pub fn set_status(app: &AppHandle, s: Status) {
    if let Some(st) = app.try_state::<Arc<AppState>>() {
        *st.status.write().unwrap() = s.clone();
    }
    let _ = app.emit("wa://status", s);
}

pub fn start(app: AppHandle, state: Arc<AppState>) {
    tauri::async_runtime::spawn(async move {
        if let Err(e) = run(app.clone(), state).await {
            log::error!("WhatsApp başlatılamadı: {e}");
            set_status(&app, Status::Disconnected);
        }
    });
}

// ---------------------------------------------------------------- dönüştürme

#[derive(Default)]
pub struct Parsed {
    pub kind: String,
    pub text: String,
    pub quoted_id: String,
    pub quoted_text: String,
    pub quoted_sender: String,
    pub mentioned: Vec<String>,
    /// (hedef mesaj id, emoji) — tepki mesajı
    pub reaction: Option<(String, String)>,
    /// Herkesten silinen mesajın id'si
    pub revoke: Option<String>,
    /// (hedef mesaj id, yeni metin) — düzenlenen mesaj
    pub edit: Option<(String, String)>,
    pub skip: bool,
}

pub fn parse_message(m: &wa::Message) -> Parsed {
    let base = m.get_base_message();
    let mut p = Parsed { kind: "other".into(), ..Default::default() };

    if let Some(r) = base.reaction_message.as_option() {
        let target = r.key.as_option().and_then(|k| k.id.clone()).unwrap_or_default();
        p.reaction = Some((target, r.text.clone().unwrap_or_default()));
        p.skip = true;
        return p;
    }
    if let Some(pm) = base.protocol_message.as_option() {
        if let Some(key) = pm.key.as_option() {
            // Revoke dışındaki protokol mesajlarında (geçmiş senkronu vb.) key bulunmaz.
            if let Some(id) = &key.id {
                if let Some(em) = pm.edited_message.as_option() {
                    let t = parse_message(em).text;
                    if !t.is_empty() { p.edit = Some((id.clone(), t)); }
                } else {
                    p.revoke = Some(id.clone());
                }
            }
        }
        p.skip = true;
        return p;
    }

    let mut ctx: Option<&wa::ContextInfo> = None;
    if let Some(t) = &base.conversation {
        p.kind = "text".into();
        p.text = t.clone();
    } else if let Some(e) = base.extended_text_message.as_option() {
        p.kind = "text".into();
        p.text = e.text.clone().unwrap_or_default();
        ctx = e.context_info.as_option();
    } else if let Some(i) = base.image_message.as_option() {
        p.kind = "image".into();
        p.text = i.caption.clone().unwrap_or_default();
        ctx = i.context_info.as_option();
    } else if let Some(v) = base.video_message.as_option() {
        p.kind = "video".into();
        p.text = v.caption.clone().unwrap_or_default();
        ctx = v.context_info.as_option();
    } else if let Some(a) = base.audio_message.as_option() {
        p.kind = if a.ptt.unwrap_or(false) { "ptt" } else { "audio" }.into();
        ctx = a.context_info.as_option();
    } else if let Some(d) = base.document_message.as_option() {
        p.kind = "document".into();
        p.text = d
            .caption
            .clone()
            .filter(|c| !c.is_empty())
            .or_else(|| d.file_name.clone())
            .unwrap_or_default();
        ctx = d.context_info.as_option();
    } else if let Some(s) = base.sticker_message.as_option() {
        p.kind = "sticker".into();
        ctx = s.context_info.as_option();
    } else if let Some(l) = base.location_message.as_option() {
        p.kind = "location".into();
        p.text = l.name.clone().or_else(|| l.address.clone()).unwrap_or_default();
    } else if let Some(pm) = base.poll_creation_message.as_option() {
        p.kind = "poll".into();
        let mut t = pm.name.clone().unwrap_or_default();
        for o in &pm.options {
            t.push_str(&format!("\n○ {}", o.option_name.clone().unwrap_or_default()));
        }
        p.text = t;
        ctx = pm.context_info.as_option();
    } else if let Some(c) = base.contact_message.as_option() {
        p.kind = "contact".into();
        p.text = contact_text(c);
    } else if let Some(ca) = base.contacts_array_message.as_option() {
        p.kind = "contact".into();
        let parts: Vec<String> = ca.contacts.iter().map(contact_text).collect();
        p.text = parts.join("\n\n");
    } else {
        // Anahtar dağıtımı, poll güncellemesi vb. teknik mesajlar gösterilmez.
        p.skip = true;
        return p;
    }

    if let Some(c) = ctx {
        p.quoted_id = c.stanza_id.clone().unwrap_or_default();
        p.quoted_sender = c.participant.clone().unwrap_or_default();
        p.mentioned = c.mentioned_jid.clone();
        if let Some(q) = c.quoted_message.as_option() {
            let qp = parse_message(q);
            p.quoted_text = if qp.text.is_empty() { kind_label(&qp.kind) } else { qp.text };
        }
    }
    p
}

/// "Ad\n+90 5xx…\n+90 …" biçiminde (numaralar vCard'dan okunur).
fn contact_text(c: &wa::message::ContactMessage) -> String {
    let mut out = c.display_name.clone().unwrap_or_default();
    if let Some(v) = c.vcard.as_ref() {
        let mut seen: Vec<String> = Vec::new();
        for line in v.lines() {
            let up = line.to_uppercase();
            let head = up.split(':').next().unwrap_or("");
            if head.split(';').next().map(|h| h.rsplit('.').next().unwrap_or(h)) == Some("TEL") {
                let val = line.rsplit(':').next().unwrap_or("").trim().to_string();
                if !val.is_empty() && !seen.contains(&val) { seen.push(val); }
            }
        }
        for t in seen { out.push('\n'); out.push_str(&t); }
    }
    out
}

fn kind_label(k: &str) -> String {
    match k {
        "image" => "Fotoğraf",
        "video" => "Video",
        "audio" | "ptt" => "Ses mesajı",
        "document" => "Belge",
        "sticker" => "Çıkartma",
        "poll" => "Anket",
        _ => "",
    }
    .into()
}

pub fn user_of(jid: &str) -> &str {
    jid.split('@').next().unwrap_or("").split(':').next().unwrap_or("")
}

pub fn label_of(state: &AppState, jid: &str) -> String { contact_label(state, jid, "") }

fn contact_label(state: &AppState, jid: &str, push: &str) -> String {
    if !push.is_empty() {
        return push.to_string();
    }
    state.db.contact_name(jid).unwrap_or_default()
}

// ---------------------------------------------------------------- olay işleme

pub(crate) fn ingest(app: &AppHandle, state: &AppState, chat: &str, sender: &str, from_me: bool, ts: i64, id: &str, push: &str, m: &wa::Message, live: bool) {
    if chat.is_empty() {
        return;
    }
    if chat.starts_with("status@") {
        // Durumlar sohbet listesine girmez; yalnızca "Güncellemeler" sekmesi için saklanır.
        let p = parse_message(m);
        if p.skip || id.is_empty() || from_me && false { return; }
        let msg = Msg { chat: "status@broadcast".into(), id: id.into(), sender: sender.into(), sender_name: contact_label(state, sender, push), from_me, ts, kind: p.kind, text: p.text, status: 0, ..Default::default() };
        if !push.is_empty() && !from_me { state.db.set_contact(sender, push, false); }
        state.db.insert_message(&msg, &m.encode_to_vec(), false);
        if live { let _ = app.emit("wa://status", ()); }
        return;
    }
    let chat = &state.db.canon_chat(chat);
    if !push.is_empty() && !from_me {
        state.db.set_contact(sender, push, false);
    }
    if let Some(pu) = m.get_base_message().poll_update_message.as_option() {
        let target = pu.poll_creation_message_key.as_option().and_then(|k| k.id.clone()).unwrap_or_default();
        if let Some(v) = pu.vote.as_option() {
            if !target.is_empty() {
                state.db.save_poll_vote(chat, &target, sender, v.enc_payload.as_deref().unwrap_or(&[]), v.enc_iv.as_deref().unwrap_or(&[]), ts);
                let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": target}));
            }
        }
        return;
    }
    if let Some(pm) = m.get_base_message().poll_creation_message.as_option() {
        let secret = m.message_context_info.as_option().and_then(|c| c.message_secret.clone())
            .or_else(|| m.get_base_message().message_context_info.as_option().and_then(|c| c.message_secret.clone()));
        if let Some(sec) = secret {
            let opts: Vec<String> = pm.options.iter().map(|o| o.option_name.clone().unwrap_or_default()).collect();
            state.db.save_poll(chat, id, sender, &sec, &opts, pm.selectable_options_count.unwrap_or(1) != 1);
        }
    }
    let p = parse_message(m);
    if let Some((target, emoji)) = &p.reaction {
        state.db.set_reaction(chat, target, sender, emoji);
        let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": target}));
        return;
    }
    if let Some((target, text)) = &p.edit {
        state.db.edit_text(chat, target, text);
        let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": target}));
        let _ = app.emit("wa://chat-updated", serde_json::json!({"chat": chat}));
        return;
    }
    if let Some(target) = &p.revoke {
        state.db.set_deleted(chat, target);
        let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": target}));
        let _ = app.emit("wa://chat-updated", serde_json::json!({"chat": chat}));
        return;
    }
    if p.skip || id.is_empty() {
        return;
    }
    let msg = Msg {
        chat: chat.into(),
        id: id.into(),
        sender: sender.into(),
        sender_name: contact_label(state, sender, push),
        from_me,
        ts,
        kind: p.kind,
        text: p.text,
        quoted_id: p.quoted_id,
        quoted_text: p.quoted_text,
        mentions_me: !from_me && {
            let (pn, lid) = (user_of(&state.me.read().unwrap()).to_string(), state.me_lid.read().unwrap().clone());
            let is_me = |j: &str| { let u = user_of(j); !u.is_empty() && (u == pn || u == lid) };
            p.mentioned.iter().any(|j| is_me(j)) || is_me(&p.quoted_sender)
        },
        quoted_sender: p.quoted_sender,
        status: if from_me { 1 } else { 0 },
        ..Default::default()
    };
    state.db.insert_message(&msg, &m.encode_to_vec(), live);
    if live {
        let _ = app.emit("wa://message", &msg);
        let _ = app.emit("wa://chat-updated", serde_json::json!({"chat": chat}));
    }
}

fn handle_history(app: &AppHandle, state: &AppState, h: &wa::HistorySync) {
    for pn in &h.pushnames {
        if let (Some(id), Some(name)) = (&pn.id, &pn.pushname) {
            state.db.set_contact(id, name, false);
        }
    }
    for m in &h.phone_number_to_lid_mappings {
        if let (Some(pn), Some(lid)) = (&m.pn_jid, &m.lid_jid) {
            state.db.learn_lid(user_of(lid), user_of(pn));
        }
    }
    for conv in &h.conversations {
        let jid = conv.id.as_str();
        if jid.is_empty() || jid.starts_with("status@") {
            continue;
        }
        // Sohbet kaydında telefon/LID karşılığı varsa eşlemeyi öğren.
        match (conv.pn_jid.as_deref(), conv.lid_jid.as_deref()) {
            (Some(pn), Some(lid)) => { state.db.learn_lid(user_of(lid), user_of(pn)); }
            (Some(pn), None) if jid.ends_with("@lid") => { state.db.learn_lid(user_of(jid), user_of(pn)); }
            (None, Some(lid)) if jid.ends_with("@s.whatsapp.net") => { state.db.learn_lid(user_of(lid), user_of(jid)); }
            _ => {}
        }
        let jid_owned = state.db.canon_chat(jid);
        let jid = jid_owned.as_str();
        state.db.upsert_chat_meta(
            jid,
            conv.name.as_deref().or(conv.display_name.as_deref()),
            conv.unread_count.map(i64::from),
            conv.pinned.map(|p| p > 0),
            conv.archived,
            conv.mute_end_time.map(|t| t as i64),
            conv.conversation_timestamp.map(|t| t as i64),
        );
        for hm in &conv.messages {
            let Some(w) = hm.message.as_option() else { continue };
            let Some(key) = w.key.as_option() else { continue };
            let Some(msg) = w.message.as_option() else { continue };
            let from_me = key.from_me.unwrap_or(false);
            let sender = if from_me {
                state.me.read().unwrap().clone()
            } else {
                w.participant
                    .clone()
                    .or_else(|| key.participant.clone())
                    .unwrap_or_else(|| jid.to_string())
            };
            ingest(
                app,
                state,
                jid,
                &sender,
                from_me,
                w.message_timestamp.unwrap_or(0) as i64,
                key.id.as_deref().unwrap_or(""),
                w.push_name.as_deref().unwrap_or(""),
                msg,
                false,
            );
            // Geçmiş senkronundaki yıldız bilgisi (telefonda yıldızlı mesajlar).
            if w.starred.unwrap_or(false) {
                state.db.star_sync(&state.db.canon_chat(&jid.to_string()), key.id.as_deref().unwrap_or(""), true);
            }
        }
    }
    let _ = app.emit("wa://chats-changed", ());
    let _ = app.emit("wa://history", ());
}

async fn run(app: AppHandle, state: Arc<AppState>) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let db_path = state.data_dir.join("whatsapp.db");
    let store = SqliteStore::open(db_path.to_string_lossy().as_ref()).await?;
    set_status(&app, Status::Starting);

    let a = app.clone();
    let s = state.clone();
    let bot = Bot::builder()
        .with_backend(store)
        .on_event(move |event, client| {
            let app = a.clone();
            let state = s.clone();
            async move {
                match &*event {
                    Event::PairingQrCode(qr) => {
                        set_status(&app, Status::Qr { code: qr.code.clone(), timeout_secs: qr.timeout.as_secs() });
                    }
                    Event::Connected(_) => {
                        if let Some(me) = client.pn() {
                            *state.me.write().unwrap() = me.to_non_ad_string();
                        }
                        if let Some(l) = client.lid() {
                            *state.me_lid.write().unwrap() = user_of(&l.to_non_ad_string()).to_string();
                        }
                        set_status(&app, Status::Connected);
                        {
                            let (st2, c2) = (state.clone(), client.clone());
                            tauri::async_runtime::spawn(async move { crate::commands::sync_groups(st2, c2).await });
                        }
                        // Telefondan rehber adı, etiket, favori ve çıkartmaları bir kez tam çek.
                        if state.db.get_setting("resync_v1").is_none() {
                            let (app2, st2, c2) = (app.clone(), state.clone(), client.clone());
                            tauri::async_runtime::spawn(async move {
                                if crate::commands::do_resync(&c2).await.is_ok() {
                                    st2.db.set_setting("resync_v1", "1");
                                    let _ = app2.emit("wa://chats-changed", ());
                                }
                            });
                        }
                    }
                    Event::Disconnected(_) => set_status(&app, Status::Disconnected),
                    Event::LoggedOut(_) => set_status(&app, Status::LoggedOut),
                    Event::Messages(batch) => {
                        for m in batch.iter() {
                            let info = &m.info;
                            {
                                let src = &info.source;
                                let alts = [src.sender_alt.as_ref(), src.recipient_alt.as_ref()];
                                for prim in [src.sender.to_string(), src.chat.to_string()] {
                                    for alt in alts.iter().flatten() {
                                        let alt = alt.to_string();
                                        let pair = if prim.ends_with("@lid") && alt.ends_with("@s.whatsapp.net") {
                                            Some((prim.as_str(), alt.as_str()))
                                        } else if prim.ends_with("@s.whatsapp.net") && alt.ends_with("@lid") {
                                            Some((alt.as_str(), prim.as_str()))
                                        } else {
                                            None
                                        };
                                        if let Some((l, p)) = pair {
                                            if state.db.learn_lid(user_of(l), user_of(p)) {
                                                let _ = app.emit("wa://chats-changed", ());
                                            }
                                        }
                                    }
                                }
                            }
                            ingest(
                                &app,
                                &state,
                                &info.source.chat.to_string(),
                                &info.source.sender.to_non_ad_string(),
                                info.source.is_from_me,
                                info.timestamp.as_secs(),
                                info.id.as_ref(),
                                info.push_name.as_str(),
                                &m.message,
                                true,
                            );
                        }
                    }
                    Event::HistorySync(lazy) => {
                        if let Some(h) = lazy.get() {
                            handle_history(&app, &state, h);
                        }
                    }
                    Event::Receipt(r) => {
                        use whatsapp_rust::types::presence::ReceiptType as T;
                        let st = match r.r#type {
                            T::Delivered => 2,
                            T::Read | T::Played => 3,
                            _ => 0,
                        };
                        if st > 0 {
                            let chat = state.db.canon_chat(&r.source.chat.to_string());
                            if chat.ends_with("@g.us") {
                                // Grupta: tüm üyeler okumadan mavi tik olmaz.
                                let sender = user_of(&r.source.sender.to_string()).to_string();
                                eprintln!("[receipt] grup={chat} gönderen={sender} tür={st} id={:?} offline={}", r.message_ids.iter().map(|i| i.to_string()).collect::<Vec<_>>(), r.offline);
                                let me = [user_of(&state.me.read().unwrap()).to_string(), state.me_lid.read().unwrap().clone()];
                                for id in &r.message_ids {
                                    let eff = state.db.group_receipt(&chat, id.as_ref(), &sender, st, r.timestamp.as_secs(), &me);
                                    if eff > 0 { state.db.set_status(&chat, id.as_ref(), eff); }
                                }
                            } else {
                                for id in &r.message_ids {
                                    state.db.set_status(&chat, id.as_ref(), st);
                                }
                            }
                            let _ = app.emit("wa://chats-changed", ());
                            let _ = app.emit("wa://receipt", serde_json::json!({"chat": chat, "ids": r.message_ids.iter().map(|i| i.to_string()).collect::<Vec<_>>(), "status": st}));
                        }
                    }
                    Event::ContactUpdate(u) => {
                        let a = &u.action;
                        let name = a.full_name.clone().filter(|n| !n.is_empty()).or_else(|| a.first_name.clone()).unwrap_or_default();
                        let jid = u.jid.to_string();
                        if let (Some(pn), Some(lid)) = (&a.pn_jid, &a.lid_jid) {
                            state.db.learn_lid(user_of(lid), user_of(pn));
                        }
                        if !name.is_empty() {
                            state.db.set_contact(&jid, &name, true);
                            for alt in [&a.pn_jid, &a.lid_jid].into_iter().flatten() {
                                state.db.set_contact(alt, &name, true);
                            }
                            let _ = app.emit("wa://chats-changed", ());
                        }
                    }
                    Event::PictureUpdate(u) => {
                        let _ = std::fs::remove_file(crate::commands::avatar_path(&state, &u.jid.to_string()));
                        let _ = app.emit("wa://picture", u.jid.to_string());
                    }
                    Event::FavoritesUpdate(u) => {
                        let ids: Vec<String> = u.action.favorites.iter().filter_map(|f| f.id.clone()).collect();
                        let ids: Vec<String> = ids.iter().map(|i| state.db.canon_chat(i)).collect();
                        state.db.set_favorites(&ids);
                        let _ = app.emit("wa://chats-changed", ());
                    }
                    Event::LabelEditUpdate(u) => {
                        let a = &u.action;
                        state.db.label_edit(&u.label_id, a.name.as_deref().unwrap_or(""), a.color.unwrap_or(0) as i64, a.deleted.unwrap_or(false));
                        let _ = app.emit("wa://labels", ());
                    }
                    Event::LabelAssociationUpdate(u) => {
                        state.db.label_assoc(&u.label_id, &state.db.canon_chat(&u.chat_jid.to_string()), u.action.labeled.unwrap_or(false));
                        let _ = app.emit("wa://chats-changed", ());
                    }
                    Event::FavoriteStickerUpdate(u) => {
                        crate::commands::on_favorite_sticker(&state, client.clone(), u.filehash.clone(), (*u.action).clone());
                    }
                    Event::PinUpdate(u) => {
                        state.db.upsert_chat_meta(&u.jid.to_string(), None, None, Some(u.action.pinned.unwrap_or(false)), None, None, None);
                        let _ = app.emit("wa://chats-changed", ());
                    }
                    Event::IncomingCall(c) => { crate::call::on_incoming(&app, &state, (**c).clone()); }
                    Event::MissedCall(m) => { let _ = app.emit("wa://call", serde_json::json!({"kind": "missed", "from": format!("{:?}", m)})); }
                    Event::StarUpdate(u) => {
                        let chat = state.db.canon_chat(&u.chat_jid.to_string());
                        state.db.star_sync(&chat, &u.message_id, u.action.starred.unwrap_or(false));
                        let _ = app.emit("wa://message-updated", serde_json::json!({"chat": chat, "id": u.message_id}));
                    }
                    Event::ArchiveUpdate(u) => {
                        state.db.upsert_chat_meta(&u.jid.to_string(), None, None, None, Some(u.action.archived.unwrap_or(false)), None, None);
                        let _ = app.emit("wa://chats-changed", ());
                    }
                    Event::ChatPresence(p) => {
                        let chat = state.db.canon_chat(&p.source.chat.to_string());
                        if !p.source.is_from_me {
                            let who = if p.source.is_group { state.db.canon_chat(&p.source.sender.to_string()) } else { String::new() };
                            let s = match p.state { wa_chat_activity::Typing => "typing", wa_chat_activity::RecordingAudio => "recording", _ => "idle" };
                            let _ = app.emit("wa://typing", serde_json::json!({"chat": chat, "who": who, "state": s}));
                        }
                    }
                    Event::MuteUpdate(u) => {
                        let until = if u.action.muted.unwrap_or(false) { u.action.mute_end_timestamp.unwrap_or(-1) } else { 0 };
                        state.db.upsert_chat_meta(&u.jid.to_string(), None, None, None, None, Some(until), None);
                        let _ = app.emit("wa://chats-changed", ());
                    }
                    Event::MarkChatAsReadUpdate(u) => {
                        if u.action.read.unwrap_or(false) {
                            state.db.mark_read(&u.jid.to_string());
                            let _ = app.emit("wa://chats-changed", ());
                        }
                    }
                    _ => {}
                }
            }
        })
        .build()
        .await?;

    *state.client.write().unwrap() = Some(bot.client());
    bot.run().await;
    Ok(())
}

pub fn app_state(app: &AppHandle) -> Result<Arc<AppState>, Box<dyn std::error::Error>> {
    let dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&dir)?;
    let db = Arc::new(Db::open(&dir.join("aiwp.db"))?);
    Ok(Arc::new(AppState {
        db,
        client: RwLock::new(None),
        me: RwLock::new(String::new()),
        me_lid: RwLock::new(String::new()),
        status: RwLock::new(Status::Starting),
        data_dir: dir,
    }))
}
