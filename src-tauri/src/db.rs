//! Yerel sohbet/mesaj deposu. WhatsApp motoru kendi oturumunu ayrı DB'de tutar;
//! burası arayüzün okuduğu "görünüm" veritabanıdır (sohbet listesi, mesajlar, ayarlar).

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;

pub struct Db(Mutex<Connection>);

#[derive(Clone, Serialize, Default)]
pub struct Chat {
    pub jid: String,
    pub name: String,
    pub is_group: bool,
    pub last_ts: i64,
    pub last_preview: String,
    pub unread: i64,
    pub pinned: bool,
    pub archived: bool,
    pub muted_until: i64,
    /// LID adresli sohbetlerde bilinen telefon numarası (yoksa boş)
    pub phone: String,
    pub favorite: bool,
    /// virgülle ayrılmış etiket id'leri
    pub labels: String,
    pub urgency: i64,
    pub urgency_reason: String,
    pub last_from: String,
    pub last_me: bool,
    pub last_status: i64,
}

#[derive(Clone, Serialize, Default)]
pub struct Label {
    pub id: String,
    pub name: String,
    pub color: i64,
}

#[derive(Clone, Serialize, Default)]
pub struct Person {
    pub name: String,
    pub phone: String,
    pub saved: bool,
}

#[derive(Clone, Serialize, Default)]
pub struct Msg {
    pub chat: String,
    pub id: String,
    pub sender: String,
    pub sender_name: String,
    pub from_me: bool,
    pub ts: i64,
    /// text | image | video | audio | ptt | document | sticker | location | contact | other
    pub kind: String,
    pub text: String,
    pub quoted_id: String,
    pub quoted_text: String,
    pub quoted_sender: String,
    pub mentions_me: bool,
    pub deleted: bool,
    pub reactions: String,
    /// 0 gönderiliyor, 1 gönderildi, 2 iletildi, 3 okundu, -1 hata
    pub status: i64,
    pub has_media: bool,
    pub media_path: String,
    pub edited: bool,
    pub starred: bool,
    pub pinned: bool,
}

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS chats(
  jid TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', is_group INTEGER NOT NULL DEFAULT 0,
  last_ts INTEGER NOT NULL DEFAULT 0, last_preview TEXT NOT NULL DEFAULT '',
  unread INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0, muted_until INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS messages(
  chat TEXT NOT NULL, id TEXT NOT NULL, sender TEXT NOT NULL DEFAULT '', sender_name TEXT NOT NULL DEFAULT '',
  from_me INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'text',
  text TEXT NOT NULL DEFAULT '', quoted_id TEXT NOT NULL DEFAULT '', quoted_text TEXT NOT NULL DEFAULT '', quoted_sender TEXT NOT NULL DEFAULT '', mentions_me INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0, reactions TEXT NOT NULL DEFAULT '', status INTEGER NOT NULL DEFAULT 1,
  raw BLOB, media_path TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(chat,id));
CREATE INDEX IF NOT EXISTS idx_msg_chat_ts ON messages(chat, ts DESC);
CREATE TABLE IF NOT EXISTS contacts(jid TEXT PRIMARY KEY, name TEXT NOT NULL, saved INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS polls(chat TEXT NOT NULL, id TEXT NOT NULL, creator TEXT NOT NULL, secret BLOB NOT NULL, options TEXT NOT NULL, multi INTEGER NOT NULL DEFAULT 0, mine TEXT NOT NULL DEFAULT '', PRIMARY KEY(chat,id));
CREATE TABLE IF NOT EXISTS poll_votes(chat TEXT NOT NULL, poll TEXT NOT NULL, voter TEXT NOT NULL, payload BLOB NOT NULL, iv BLOB NOT NULL, ts INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(chat,poll,voter));
CREATE TABLE IF NOT EXISTS lid_map(lid TEXT PRIMARY KEY, pn TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_lid_pn ON lid_map(pn);
CREATE TABLE IF NOT EXISTS group_members(grp TEXT NOT NULL, user TEXT NOT NULL, jid TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', admin INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(grp,user));
CREATE INDEX IF NOT EXISTS idx_gm_phone ON group_members(phone);
CREATE TABLE IF NOT EXISTS labels(id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', color INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS chat_labels(label TEXT NOT NULL, chat TEXT NOT NULL, PRIMARY KEY(label,chat));
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
"#;

impl Db {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let c = Connection::open(path)?;
        c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;")?;
        c.execute_batch(SCHEMA)?;
        // Eski sürümlerden geçiş (sütun varsa hata yok sayılır).
        for sql in [
            "ALTER TABLE contacts ADD COLUMN saved INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE chats ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE messages ADD COLUMN mentions_me INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE chats ADD COLUMN urgency INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE chats ADD COLUMN urgency_reason TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE messages ADD COLUMN quoted_sender TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE messages ADD COLUMN ftext TEXT",
            "ALTER TABLE messages ADD COLUMN flags INTEGER NOT NULL DEFAULT 0",
        ] {
            let _ = c.execute(sql, []);
        }
        // Arama için katlanmış metin: eski kayıtlar için bir kez doldur.
        {
            let rows: Vec<(i64, String)> = {
                let mut st = c.prepare("SELECT rowid, text FROM messages WHERE ftext IS NULL")?;
                let it = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
                it.flatten().collect()
            };
            if !rows.is_empty() {
                let tx = c.unchecked_transaction()?;
                for (id, t) in rows { let _ = tx.execute("UPDATE messages SET ftext=?2 WHERE rowid=?1", params![id, fold(&t)]); }
                tx.commit()?;
            }
        }
        let _ = c.execute("CREATE INDEX IF NOT EXISTS idx_msg_chat_ts ON messages(chat, ts)", []);
        let _ = c.execute_batch("CREATE TABLE IF NOT EXISTS receipts(chat TEXT NOT NULL, id TEXT NOT NULL, user TEXT NOT NULL, st INTEGER NOT NULL, PRIMARY KEY(chat,id,user));");
        let _ = c.execute("ALTER TABLE receipts ADD COLUMN dts INTEGER NOT NULL DEFAULT 0", []);
        let _ = c.execute("ALTER TABLE receipts ADD COLUMN rts INTEGER NOT NULL DEFAULT 0", []);
        // Hızlı mesaj arama: trigram FTS5 (alt dize eşleşmesi, ≥3 karakter). Harici içerik tablosu, tetikleyicilerle senkron.
        let had_fts: bool = c.query_row("SELECT count(*) FROM sqlite_master WHERE name='msg_fts'", [], |r| r.get::<_, i64>(0)).unwrap_or(0) > 0;
        if c.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS msg_fts USING fts5(ftext, content='messages', content_rowid='rowid', tokenize='trigram');
             CREATE TRIGGER IF NOT EXISTS msg_fts_ai AFTER INSERT ON messages BEGIN INSERT INTO msg_fts(rowid, ftext) VALUES (new.rowid, COALESCE(new.ftext,'')); END;
             CREATE TRIGGER IF NOT EXISTS msg_fts_ad AFTER DELETE ON messages BEGIN INSERT INTO msg_fts(msg_fts, rowid, ftext) VALUES ('delete', old.rowid, COALESCE(old.ftext,'')); END;
             CREATE TRIGGER IF NOT EXISTS msg_fts_au AFTER UPDATE OF ftext ON messages BEGIN
               INSERT INTO msg_fts(msg_fts, rowid, ftext) VALUES ('delete', old.rowid, COALESCE(old.ftext,''));
               INSERT INTO msg_fts(rowid, ftext) VALUES (new.rowid, COALESCE(new.ftext,'')); END;").is_ok() && !had_fts {
            let _ = c.execute("INSERT INTO msg_fts(msg_fts) VALUES('rebuild')", []);
        }
        // Eski sürümde push adları sohbet adı olarak kaydediliyordu; bir kez temizle.
        let done: Option<String> = c
            .query_row("SELECT value FROM settings WHERE key='names_v2'", [], |r| r.get(0))
            .optional()?;
        if done.is_none() {
            let _ = c.execute("UPDATE chats SET name='' WHERE is_group=0", []);
            let _ = c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('names_v2','1')", []);
        }
        Ok(Db(Mutex::new(c)))
    }

    fn c(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ---- ayarlar ----
    pub fn get_setting(&self, key: &str) -> Option<String> {
        self.c()
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }
    pub fn set_setting(&self, key: &str, value: &str) {
        let _ = self.c().execute(
            "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [key, value],
        );
    }

    // ---- kişiler ----
    /// `saved` true ise rehberdeki kayıtlı ad; push adı kayıtlı adın üzerine yazmaz.
    pub fn set_contact(&self, jid: &str, name: &str, saved: bool) {
        if name.trim().is_empty() {
            return;
        }
        let _ = self.c().execute(
            "INSERT INTO contacts(jid,name,saved) VALUES(?1,?2,?3)
             ON CONFLICT(jid) DO UPDATE SET
               name=CASE WHEN contacts.saved=1 AND excluded.saved=0 THEN contacts.name ELSE excluded.name END,
               saved=MAX(contacts.saved,excluded.saved)",
            params![jid, name, saved as i64],
        );
    }

    pub fn contact_name(&self, jid: &str) -> Option<String> {
        self.contact_info(jid).map(|p| p.name).filter(|n| !n.is_empty())
    }

    /// Kişinin bilinen adı (kayıtlı > push adı) ve telefonu.
    pub fn contact_info(&self, jid: &str) -> Option<Person> {
        let c = self.c();
        let user = jid.split('@').next().unwrap_or("").split(':').next().unwrap_or("").to_string();
        let found: Option<(String, bool)> = c
            .query_row(
                "SELECT name, saved FROM contacts WHERE jid IN (?1,
                    (SELECT pn||'@s.whatsapp.net' FROM lid_map WHERE lid=?2),
                    (SELECT lid||'@lid' FROM lid_map WHERE pn=?2))
                 ORDER BY saved DESC LIMIT 1",
                params![jid, user],
                |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)),
            )
            .optional()
            .ok()
            .flatten();
        let name = found.as_ref().map(|f| f.0.clone());
        let saved = found.map(|f| f.1).unwrap_or(false);
        let phone = if jid.ends_with("@lid") {
            c.query_row("SELECT pn FROM lid_map WHERE lid=?1", [&user], |r| r.get::<_, String>(0))
                .optional()
                .ok()
                .flatten()
                .unwrap_or_default()
        } else if jid.ends_with("@s.whatsapp.net") {
            user
        } else {
            String::new()
        };
        if name.is_none() && phone.is_empty() {
            return None;
        }
        Some(Person { name: name.unwrap_or_default(), phone, saved })
    }

    // ---- LID <-> telefon ----
    pub fn lid_to_pn(&self, lid_user: &str) -> Option<String> {
        self.c()
            .query_row("SELECT pn FROM lid_map WHERE lid=?1", [lid_user], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    /// Eşlemeyi kaydeder; varsa LID sohbetini telefon sohbetiyle birleştirir.
    /// Birleştirme olduysa true döner.
    pub fn learn_lid(&self, lid_user: &str, pn_user: &str) -> bool {
        if lid_user.is_empty() || pn_user.is_empty() {
            return false;
        }
        let c = self.c();
        let _ = c.execute(
            "INSERT INTO lid_map(lid,pn) VALUES(?1,?2) ON CONFLICT(lid) DO UPDATE SET pn=excluded.pn",
            [lid_user, pn_user],
        );
        let lid = format!("{lid_user}@lid");
        let pn = format!("{pn_user}@s.whatsapp.net");
        let has_lid: bool = c
            .query_row("SELECT 1 FROM chats WHERE jid=?1", [&lid], |_| Ok(true))
            .optional()
            .ok()
            .flatten()
            .unwrap_or(false);
        if !has_lid {
            return false;
        }
        let has_pn: bool = c
            .query_row("SELECT 1 FROM chats WHERE jid=?1", [&pn], |_| Ok(true))
            .optional()
            .ok()
            .flatten()
            .unwrap_or(false);
        let _ = c.execute("UPDATE OR IGNORE messages SET chat=?2 WHERE chat=?1", [&lid, &pn]);
        let _ = c.execute("DELETE FROM messages WHERE chat=?1", [&lid]);
        let _ = c.execute("UPDATE OR IGNORE chat_labels SET chat=?2 WHERE chat=?1", [&lid, &pn]);
        if has_pn {
            let _ = c.execute(
                "UPDATE chats SET
                   last_preview=CASE WHEN (SELECT last_ts FROM chats WHERE jid=?1)>last_ts THEN (SELECT last_preview FROM chats WHERE jid=?1) ELSE last_preview END,
                   last_ts=MAX(last_ts,(SELECT last_ts FROM chats WHERE jid=?1)),
                   unread=unread+(SELECT unread FROM chats WHERE jid=?1),
                   pinned=MAX(pinned,(SELECT pinned FROM chats WHERE jid=?1)),
                   favorite=MAX(favorite,(SELECT favorite FROM chats WHERE jid=?1))
                 WHERE jid=?2",
                [&lid, &pn],
            );
            let _ = c.execute("DELETE FROM chats WHERE jid=?1", [&lid]);
        } else {
            let _ = c.execute("UPDATE chats SET jid=?2 WHERE jid=?1", [&lid, &pn]);
        }
        true
    }

    /// LID adresli sohbet, eşleme biliniyorsa telefon adresine çevrilir.
    pub fn canon_chat(&self, jid: &str) -> String {
        if let Some(u) = jid.strip_suffix("@lid") {
            if let Some(pn) = self.lid_to_pn(u) {
                return format!("{pn}@s.whatsapp.net");
            }
        }
        jid.to_string()
    }

    pub fn unresolved_lids(&self) -> Vec<String> {
        let c = self.c();
        let mut st = match c.prepare(
            "SELECT jid FROM chats WHERE jid LIKE '%@lid' AND substr(jid,1,instr(jid,'@')-1) NOT IN (SELECT lid FROM lid_map)",
        ) {
            Ok(s) => s,
            Err(_) => return vec![],
        };
        st.query_map([], |r| r.get(0)).map(|it| it.flatten().collect()).unwrap_or_default()
    }

    // ---- favori / etiket ----
    pub fn set_favorites(&self, jids: &[String]) {
        let c = self.c();
        let _ = c.execute("UPDATE chats SET favorite=0", []);
        for j in jids {
            let _ = c.execute("INSERT OR IGNORE INTO chats(jid,is_group) VALUES(?1,?2)", params![j, j.ends_with("@g.us") as i64]);
            let _ = c.execute("UPDATE chats SET favorite=1 WHERE jid=?1", [j]);
        }
    }
    pub fn set_favorite(&self, jid: &str, fav: bool) {
        let _ = self.c().execute("UPDATE chats SET favorite=?2 WHERE jid=?1", params![jid, fav as i64]);
    }
    pub fn label_edit(&self, id: &str, name: &str, color: i64, deleted: bool) {
        let _ = self.c().execute(
            "INSERT INTO labels(id,name,color,deleted) VALUES(?1,?2,?3,?4)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name,color=excluded.color,deleted=excluded.deleted",
            params![id, name, color, deleted as i64],
        );
    }
    pub fn label_assoc(&self, label: &str, chat: &str, on: bool) {
        let c = self.c();
        if on {
            let _ = c.execute("INSERT OR IGNORE INTO chat_labels(label,chat) VALUES(?1,?2)", [label, chat]);
        } else {
            let _ = c.execute("DELETE FROM chat_labels WHERE label=?1 AND chat=?2", [label, chat]);
        }
    }
    pub fn list_labels(&self) -> Vec<Label> {
        let c = self.c();
        let mut st = match c.prepare("SELECT MIN(id),name,MIN(color) FROM labels WHERE deleted=0 AND name<>'' AND name NOT IN ('Favoriler','Gruplar','Okunmamış','Tümü','Favorites','Groups','Unread') GROUP BY name ORDER BY name") {
            Ok(s) => s,
            Err(_) => return vec![],
        };
        st.query_map([], |r| Ok(Label { id: r.get(0)?, name: r.get(1)?, color: r.get(2)? }))
            .map(|it| it.flatten().collect())
            .unwrap_or_default()
    }

    // ---- grup üyeleri ----
    pub fn set_group_members(&self, grp: &str, members: &[(String, String, String, bool)]) {
        let c = self.c();
        let _ = c.execute("DELETE FROM group_members WHERE grp=?1", [grp]);
        for (user, jid, phone, admin) in members {
            let _ = c.execute(
                "INSERT OR REPLACE INTO group_members(grp,user,jid,phone,admin) VALUES(?1,?2,?3,?4,?5)",
                params![grp, user, jid, phone, *admin as i64],
            );
        }
    }
    pub fn groups_of(&self, users: &[String]) -> Vec<String> {
        let c = self.c();
        let mut out = vec![];
        for u in users.iter().filter(|u| !u.is_empty()) {
            if let Ok(mut st) = c.prepare("SELECT DISTINCT grp FROM group_members WHERE user=?1 OR phone=?1") {
                if let Ok(it) = st.query_map([u], |r| r.get::<_, String>(0)) {
                    for g in it.flatten() {
                        if !out.contains(&g) {
                            out.push(g);
                        }
                    }
                }
            }
        }
        out
    }
    pub fn pn_to_lid(&self, pn: &str) -> Option<String> {
        self.c()
            .query_row("SELECT lid FROM lid_map WHERE pn=?1", [pn], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }
    pub fn chat_name(&self, jid: &str) -> String {
        self.c()
            .query_row("SELECT name FROM chats WHERE jid=?1", [jid], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
            .unwrap_or_default()
    }
    pub fn recent_sticker_paths(&self, limit: i64) -> Vec<String> {
        let c = self.c();
        let mut st = match c.prepare("SELECT media_path FROM messages WHERE kind='sticker' AND media_path<>'' GROUP BY media_path ORDER BY MAX(ts) DESC LIMIT ?1") {
            Ok(s) => s,
            Err(_) => return vec![],
        };
        st.query_map([limit], |r| r.get(0)).map(|it| it.flatten().collect()).unwrap_or_default()
    }

    pub fn status_groups(&self, since: i64) -> Vec<(String, i64, i64)> {
        let c = self.c();
        let mut st = c.prepare("SELECT sender, MAX(ts), COUNT(*) FROM messages WHERE chat='status@broadcast' AND ts>?1 AND deleted=0 GROUP BY sender ORDER BY MAX(ts) DESC").unwrap();
        st.query_map([since], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().flatten().collect()
    }
    pub fn status_items(&self, sender: &str, since: i64) -> Vec<Msg> {
        let c = self.c();
        let mut st = c.prepare(&format!("{SELECT_MSG} WHERE chat='status@broadcast' AND sender=?1 AND ts>?2 AND deleted=0 ORDER BY ts")).unwrap();
        st.query_map(params![sender, since], row_to_msg).unwrap().flatten().collect()
    }
    pub fn channel_info(&self, jid: &str) -> (i64, String, i64) {
        self.c().query_row("SELECT last_ts,last_preview,unread FROM chats WHERE jid=?1", [jid], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap_or((0, String::new(), 0))
    }
    pub fn upsert_channel(&self, jid: &str, name: &str) {
        let c = self.c();
        let _ = c.execute("INSERT OR IGNORE INTO chats(jid,is_group) VALUES(?1,0)", [jid]);
        let _ = c.execute("UPDATE chats SET name=?2 WHERE jid=?1", params![jid, name]);
    }

    pub fn saved_contact_jids(&self) -> Vec<String> {
        let c = self.c();
        let mut st = c.prepare("SELECT jid FROM contacts WHERE saved=1 AND (jid LIKE '%@s.whatsapp.net' OR jid LIKE '%@lid')").unwrap();
        st.query_map([], |r| r.get(0)).unwrap().flatten().collect()
    }

    pub fn pending_stickers(&self, limit: i64) -> Vec<(String, String)> {
        let c = self.c();
        let mut st = c.prepare("SELECT chat,id FROM messages WHERE kind='sticker' AND media_path='' AND deleted=0 ORDER BY ts DESC LIMIT ?1").unwrap();
        st.query_map([limit], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().flatten().collect()
    }

    // ---- yerel silme ----
    pub fn clear_chat(&self, jid: &str) {
        let c = self.c();
        let _ = c.execute("DELETE FROM messages WHERE chat=?1", [jid]);
        let _ = c.execute("UPDATE chats SET last_preview='', unread=0 WHERE jid=?1", [jid]);
    }
    pub fn delete_chat(&self, jid: &str) {
        let c = self.c();
        let _ = c.execute("DELETE FROM messages WHERE chat=?1", [jid]);
        let _ = c.execute("DELETE FROM chat_labels WHERE chat=?1", [jid]);
        let _ = c.execute("DELETE FROM chats WHERE jid=?1", [jid]);
    }
    pub fn delete_message(&self, chat: &str, id: &str) {
        let _ = self.c().execute("DELETE FROM messages WHERE chat=?1 AND id=?2", [chat, id]);
    }

    // ---- sohbetler ----
    pub fn upsert_chat_meta(
        &self,
        jid: &str,
        name: Option<&str>,
        unread: Option<i64>,
        pinned: Option<bool>,
        archived: Option<bool>,
        muted_until: Option<i64>,
        last_ts: Option<i64>,
    ) {
        let is_group = jid.ends_with("@g.us") as i64;
        let c = self.c();
        let _ = c.execute(
            "INSERT OR IGNORE INTO chats(jid,is_group) VALUES(?1,?2)",
            params![jid, is_group],
        );
        if let Some(n) = name.filter(|n| !n.is_empty()) {
            let _ = c.execute("UPDATE chats SET name=?2 WHERE jid=?1", params![jid, n]);
        }
        if let Some(u) = unread {
            let _ = c.execute("UPDATE chats SET unread=?2 WHERE jid=?1", params![jid, u]);
        }
        if let Some(p) = pinned {
            let _ = c.execute("UPDATE chats SET pinned=?2 WHERE jid=?1", params![jid, p as i64]);
        }
        if let Some(a) = archived {
            let _ = c.execute("UPDATE chats SET archived=?2 WHERE jid=?1", params![jid, a as i64]);
        }
        if let Some(m) = muted_until {
            let _ = c.execute("UPDATE chats SET muted_until=?2 WHERE jid=?1", params![jid, m]);
        }
        if let Some(t) = last_ts {
            let _ = c.execute(
                "UPDATE chats SET last_ts=MAX(last_ts,?2) WHERE jid=?1",
                params![jid, t],
            );
        }
    }

    pub fn list_chats(&self, query: &str, archived: bool) -> Vec<Chat> {
        let c = self.c();
        let like = format!("%{}%", query.to_lowercase());
        let mut st = match c.prepare(
            "WITH x AS (SELECT c.*, substr(c.jid,1,instr(c.jid,'@')-1) AS u FROM chats c)
             SELECT x.jid,
                CASE WHEN x.is_group=1 THEN x.name ELSE COALESCE(
                  (SELECT name FROM contacts WHERE saved=1 AND jid IN (x.jid,
                      (SELECT pn||'@s.whatsapp.net' FROM lid_map WHERE lid=x.u),
                      (SELECT lid||'@lid' FROM lid_map WHERE pn=x.u)) LIMIT 1),
                  NULLIF(x.name,''),
                  '') END,
                x.is_group, x.last_ts, x.last_preview, x.unread, x.pinned, x.archived, x.muted_until,
                COALESCE((SELECT pn FROM lid_map WHERE lid=x.u),''), x.favorite,
                COALESCE((SELECT group_concat(label) FROM chat_labels WHERE chat=x.jid),''), x.urgency, x.urgency_reason,
                CASE WHEN x.is_group=1 THEN COALESCE((
                  SELECT CASE WHEN m.from_me=1 THEN 'Sen' ELSE COALESCE(
                    (SELECT name FROM contacts WHERE saved=1 AND jid IN (m.sender,
                        (SELECT pn||'@s.whatsapp.net' FROM lid_map WHERE lid=substr(m.sender,1,instr(m.sender,'@')-1)),
                        (SELECT lid||'@lid' FROM lid_map WHERE pn=substr(m.sender,1,instr(m.sender,'@')-1))) LIMIT 1),
                    '~'||NULLIF(m.sender_name,''),
                    '~'||(SELECT NULLIF(name,'') FROM contacts WHERE jid IN (m.sender,
                        (SELECT pn||'@s.whatsapp.net' FROM lid_map WHERE lid=substr(m.sender,1,instr(m.sender,'@')-1)),
                        (SELECT lid||'@lid' FROM lid_map WHERE pn=substr(m.sender,1,instr(m.sender,'@')-1))) LIMIT 1),
                    (SELECT pn FROM lid_map WHERE lid=substr(m.sender,1,instr(m.sender,'@')-1)),
                    CASE WHEN m.sender LIKE '%@s.whatsapp.net' THEN substr(m.sender,1,instr(m.sender,'@')-1) END,
                    '') END
                  FROM messages m WHERE m.chat=x.jid ORDER BY m.ts DESC LIMIT 1), '') ELSE '' END,
                COALESCE((SELECT from_me FROM messages WHERE chat=x.jid ORDER BY ts DESC LIMIT 1),0),
                COALESCE((SELECT status FROM messages WHERE chat=x.jid ORDER BY ts DESC LIMIT 1),0)
             FROM x
             WHERE x.archived=?1 AND x.jid NOT LIKE 'status@%' AND x.jid NOT LIKE '%@newsletter' AND (x.last_ts>0 OR x.is_group=1 OR x.last_preview<>'')
               AND (?2='%%' OR lower(x.name) LIKE ?2 OR x.jid LIKE ?2
                    OR lower(COALESCE((SELECT name FROM contacts WHERE jid=x.jid),'')) LIKE ?2)
             ORDER BY x.pinned DESC, x.last_ts DESC LIMIT 2000",
        ) {
            Ok(s) => s,
            Err(e) => {
                log::error!("list_chats sorgusu: {e}");
                return vec![];
            }
        };
        st.query_map(params![archived as i64, like], |r| {
            Ok(Chat {
                jid: r.get(0)?,
                name: r.get(1)?,
                is_group: r.get::<_, i64>(2)? != 0,
                last_ts: r.get(3)?,
                last_preview: r.get(4)?,
                unread: r.get(5)?,
                pinned: r.get::<_, i64>(6)? != 0,
                archived: r.get::<_, i64>(7)? != 0,
                muted_until: r.get(8)?,
                phone: r.get(9)?,
                favorite: r.get::<_, i64>(10)? != 0,
                labels: r.get(11)?,
                urgency: r.get(12)?,
                urgency_reason: r.get(13)?,
                last_from: r.get(14)?,
                last_me: r.get::<_, i64>(15)? != 0,
                last_status: r.get(16)?,
            })
        })
        .map(|it| it.flatten().collect())
        .unwrap_or_default()
    }

    pub fn save_poll(&self, chat: &str, id: &str, creator: &str, secret: &[u8], options: &[String], multi: bool) {
        let _ = self.c().execute("INSERT OR IGNORE INTO polls(chat,id,creator,secret,options,multi) VALUES(?1,?2,?3,?4,?5,?6)", params![chat, id, creator, secret, options.join("\n"), multi as i64]);
    }
    pub fn get_poll(&self, chat: &str, id: &str) -> Option<(String, Vec<u8>, Vec<String>, bool, String)> {
        self.c().query_row("SELECT creator,secret,options,multi,mine FROM polls WHERE chat=?1 AND id=?2", params![chat, id], |r| {
            let o: String = r.get(2)?;
            Ok((r.get(0)?, r.get(1)?, o.split('\n').map(String::from).collect(), r.get::<_, i64>(3)? != 0, r.get(4)?))
        }).ok()
    }
    pub fn set_poll_mine(&self, chat: &str, id: &str, mine: &str) {
        let _ = self.c().execute("UPDATE polls SET mine=?3 WHERE chat=?1 AND id=?2", params![chat, id, mine]);
    }
    pub fn save_poll_vote(&self, chat: &str, poll: &str, voter: &str, payload: &[u8], iv: &[u8], ts: i64) {
        let _ = self.c().execute("INSERT INTO poll_votes(chat,poll,voter,payload,iv,ts) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(chat,poll,voter) DO UPDATE SET payload=?4, iv=?5, ts=?6 WHERE ts<=?6", params![chat, poll, voter, payload, iv, ts]);
    }
    pub fn poll_votes(&self, chat: &str, poll: &str) -> Vec<(String, Vec<u8>, Vec<u8>)> {
        let c = self.c();
        let mut st = c.prepare("SELECT voter,payload,iv FROM poll_votes WHERE chat=?1 AND poll=?2 ORDER BY ts").unwrap();
        st.query_map(params![chat, poll], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().flatten().collect()
    }

    pub fn set_urgency(&self, jid: &str, score: i64, reason: &str) {
        let _ = self.c().execute("UPDATE chats SET urgency=?2, urgency_reason=?3 WHERE jid=?1", params![jid, score, reason]);
    }

    pub fn mark_read(&self, jid: &str) {
        let _ = self.c().execute("UPDATE chats SET unread=0, urgency=0, urgency_reason='' WHERE jid=?1", [jid]);
    }

    // ---- mesajlar ----
    /// Mesajı kaydeder; sohbetin son mesaj bilgisini ve okunmamış sayısını günceller.
    pub fn insert_message(&self, m: &Msg, raw: &[u8], count_unread: bool) {
        let c = self.c();
        let is_group = m.chat.ends_with("@g.us") as i64;
        let _ = c.execute(
            "INSERT OR IGNORE INTO chats(jid,is_group) VALUES(?1,?2)",
            params![m.chat, is_group],
        );
        let inserted = c
            .execute(
                "INSERT OR IGNORE INTO messages(chat,id,sender,sender_name,from_me,ts,kind,text,quoted_id,quoted_text,status,raw,quoted_sender,mentions_me,ftext)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
                params![
                    m.chat, m.id, m.sender, m.sender_name, m.from_me as i64, m.ts, m.kind, m.text,
                    m.quoted_id, m.quoted_text, m.status, raw, m.quoted_sender, m.mentions_me as i64, fold(&m.text)
                ],
            )
            .unwrap_or(0);
        if inserted == 0 {
            return;
        }
        // Teşhis: aynı sohbet/gönderen/saniye ve aynı içerikle farklı kimlikli ikinci mesaj geldiyse kaydet.
        if let Ok(other) = c.query_row(
            "SELECT id FROM messages WHERE chat=?1 AND ts=?2 AND sender=?3 AND id<>?4 AND raw=?5 LIMIT 1",
            params![m.chat, m.ts, m.sender, m.id, raw], |r| r.get::<_, String>(0)) {
            eprintln!("[dup] aynı içerikli ikinci mesaj: chat={} yeni={} önceki={} tür={}", m.chat, m.id, other, m.kind);
        }
        let preview = preview_of(m);
        let _ = c.execute(
            "UPDATE chats SET last_preview=CASE WHEN ?2>=last_ts THEN ?3 ELSE last_preview END,
                              last_ts=MAX(last_ts,?2),
                              unread=unread+?4 WHERE jid=?1",
            params![m.chat, m.ts, preview, if count_unread && !m.from_me { 1 } else { 0 }],
        );
    }

    pub fn get_messages(&self, chat: &str, before_ts: Option<i64>, limit: i64) -> Vec<Msg> {
        let c = self.c();
        let mut st = match c.prepare(&format!(
            "{SELECT_MSG} WHERE chat=?1 AND ts<?2 ORDER BY ts DESC, rowid DESC LIMIT ?3"
        )) {
            Ok(s) => s,
            Err(_) => return vec![],
        };
        let mut v: Vec<Msg> = st
            .query_map(params![chat, before_ts.unwrap_or(i64::MAX), limit], row_to_msg)
            .map(|it| it.flatten().collect())
            .unwrap_or_default();
        v.reverse();
        v
    }

    pub fn oldest_message(&self, chat: &str) -> Option<(String, bool, i64)> {
        self.c()
            .query_row(
                "SELECT id,from_me,ts FROM messages WHERE chat=?1 ORDER BY ts ASC, rowid ASC LIMIT 1",
                [chat],
                |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0, r.get(2)?)),
            )
            .optional()
            .ok()
            .flatten()
    }

    pub fn get_message(&self, chat: &str, id: &str) -> Option<Msg> {
        self.c()
            .query_row(&format!("{SELECT_MSG} WHERE chat=?1 AND id=?2"), [chat, id], row_to_msg)
            .optional()
            .ok()
            .flatten()
    }

    pub fn get_raw(&self, chat: &str, id: &str) -> Option<Vec<u8>> {
        self.c()
            .query_row("SELECT raw FROM messages WHERE chat=?1 AND id=?2", [chat, id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    pub fn set_media_path(&self, chat: &str, id: &str, path: &str) {
        let _ = self.c().execute(
            "UPDATE messages SET media_path=?3 WHERE chat=?1 AND id=?2",
            [chat, id, path],
        );
    }

    /// Grup mesajı için bir üyenin makbuzunu kaydeder; WhatsApp gibi, mesajın durumu ancak
    /// TÜM üyeler iletildi/okudu olunca yükselir (çift tik / mavi tik). Etkin durumu döndürür (0 = değişiklik yok).
    pub fn group_receipt(&self, chat: &str, id: &str, user: &str, st: i64, ts: i64, me: &[String]) -> i64 {
        let c = self.c();
        let norm = |u: &str| -> String { c.query_row("SELECT pn FROM lid_map WHERE lid=?1", params![u], |r| r.get::<_, String>(0)).unwrap_or_else(|_| u.to_string()) };
        let mine: Vec<String> = me.iter().filter(|s| !s.is_empty()).map(|s| norm(s)).collect();
        let u = norm(user);
        if mine.contains(&u) { return 0; }
        let _ = c.execute("INSERT INTO receipts(chat,id,user,st) VALUES(?1,?2,?3,?4) ON CONFLICT(chat,id,user) DO UPDATE SET st=MAX(st,?4)", params![chat, id, u, st]);
        if st >= 2 { let _ = c.execute("UPDATE receipts SET dts=?4 WHERE chat=?1 AND id=?2 AND user=?3 AND dts=0", params![chat, id, u, ts]); }
        if st >= 3 { let _ = c.execute("UPDATE receipts SET rts=?4 WHERE chat=?1 AND id=?2 AND user=?3 AND rts=0", params![chat, id, u, ts]); }
        let members: std::collections::HashSet<String> = c.prepare("SELECT user FROM group_members WHERE grp=?1").ok()
            .and_then(|mut s| s.query_map(params![chat], |r| r.get::<_, String>(0)).ok().map(|it| it.flatten().collect::<Vec<_>>()))
            .unwrap_or_default().into_iter().map(|m| norm(&m)).filter(|m| !mine.contains(m)).collect();
        if members.is_empty() { return 0; }
        let got: Vec<(String, i64)> = c.prepare("SELECT user, st FROM receipts WHERE chat=?1 AND id=?2").ok()
            .and_then(|mut s| s.query_map(params![chat, id], |r| Ok((r.get(0)?, r.get(1)?))).ok().map(|it| it.flatten().collect()))
            .unwrap_or_default();
        let count = |min: i64| members.iter().filter(|m| got.iter().any(|(g, s)| g == *m && *s >= min)).count();
        if count(3) >= members.len() { 3 } else if count(2) >= members.len() { 2 } else { 0 }
    }

    /// Grup mesajı için her üyenin durumu: (üye, iletildi zamanı, okundu zamanı); 0 = henüz değil.
    pub fn receipt_details(&self, chat: &str, id: &str, me: &[String]) -> Vec<(String, i64, i64)> {
        let c = self.c();
        let norm = |u: &str| -> String { c.query_row("SELECT pn FROM lid_map WHERE lid=?1", params![u], |r| r.get::<_, String>(0)).unwrap_or_else(|_| u.to_string()) };
        let mine: Vec<String> = me.iter().filter(|s| !s.is_empty()).map(|s| norm(s)).collect();
        let members: Vec<String> = c.prepare("SELECT user FROM group_members WHERE grp=?1").ok()
            .and_then(|mut s| s.query_map(params![chat], |r| r.get::<_, String>(0)).ok().map(|it| it.flatten().collect::<Vec<_>>()))
            .unwrap_or_default().into_iter().map(|m| norm(&m)).filter(|m| !mine.contains(m)).collect();
        let got: Vec<(String, i64, i64, i64)> = c.prepare("SELECT user, st, dts, rts FROM receipts WHERE chat=?1 AND id=?2").ok()
            .and_then(|mut s| s.query_map(params![chat, id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).ok().map(|it| it.flatten().collect()))
            .unwrap_or_default();
        let mut all: Vec<String> = members;
        for (u, ..) in &got { if !all.contains(u) { all.push(u.clone()); } }
        all.into_iter().map(|u| {
            let g = got.iter().find(|x| x.0 == u);
            let (st, d, r) = g.map(|x| (x.1, x.2, x.3)).unwrap_or((0, 0, 0));
            (u, if st >= 2 { d.max(1) } else { 0 }, if st >= 3 { r.max(1) } else { 0 })
        }).collect()
    }

    pub fn set_status(&self, chat: &str, id: &str, status: i64) {
        let c = self.c();
        let n = c.execute(
            "UPDATE messages SET status=MAX(status,?3) WHERE chat=?1 AND id=?2 AND status>=0",
            params![chat, id, status],
        ).unwrap_or(0);
        if n == 0 {
            // Sohbet adresi (LID/telefon) farklı gelmiş olabilir: kimliğe göre dene.
            let _ = c.execute("UPDATE messages SET status=MAX(status,?2) WHERE id=?1 AND from_me=1 AND status>=0", params![id, status]);
        }
    }

    pub fn set_flag(&self, chat: &str, id: &str, bit: i64, on: bool) {
        let sql = if on { "UPDATE messages SET flags=flags|?3 WHERE chat=?1 AND id=?2" } else { "UPDATE messages SET flags=flags&~?3 WHERE chat=?1 AND id=?2" };
        let _ = self.c().execute(sql, rusqlite::params![chat, id, bit]);
    }

    /// Telefondan gelen yıldız değişikliği: mesaj henüz yoksa beklemeye alınır (geçmiş sonradan gelebilir).
    pub fn star_sync(&self, chat: &str, id: &str, on: bool) {
        let c = self.c();
        let _ = c.execute("CREATE TABLE IF NOT EXISTS star_sync (chat TEXT NOT NULL, id TEXT NOT NULL, on_ INTEGER NOT NULL, PRIMARY KEY(chat,id))", []);
        let _ = c.execute("INSERT OR REPLACE INTO star_sync(chat,id,on_) VALUES(?1,?2,?3)", rusqlite::params![chat, id, on as i64]);
        drop(c);
        self.apply_star_sync();
    }
    pub fn apply_star_sync(&self) {
        let c = self.c();
        if c.prepare("SELECT 1 FROM star_sync LIMIT 1").is_err() { return; }
        let _ = c.execute("UPDATE messages SET flags = flags | 2 WHERE EXISTS (SELECT 1 FROM star_sync s WHERE s.chat=messages.chat AND s.id=messages.id AND s.on_=1)", []);
        let _ = c.execute("UPDATE messages SET flags = flags & ~2 WHERE EXISTS (SELECT 1 FROM star_sync s WHERE s.chat=messages.chat AND s.id=messages.id AND s.on_=0)", []);
    }

    pub fn edit_text(&self, chat: &str, id: &str, text: &str) {
        let _ = self.c().execute("UPDATE messages SET text=?3, ftext=?4, flags=flags|1 WHERE chat=?1 AND id=?2", rusqlite::params![chat, id, text, fold(text)]);
        let _ = self.c().execute("UPDATE chats SET last_preview=?3 WHERE jid=?1 AND last_ts=(SELECT ts FROM messages WHERE chat=?1 AND id=?2)", rusqlite::params![chat, id, text.chars().take(120).collect::<String>()]);
    }

    pub fn pinned_messages(&self, chat: &str) -> Vec<Msg> {
        let c = self.c();
        let sql = format!("{SELECT_MSG} WHERE chat=?1 AND flags&4<>0 AND deleted=0 ORDER BY ts DESC LIMIT 20");
        let mut st = match c.prepare(&sql) { Ok(s) => s, Err(_) => return vec![] };
        st.query_map([chat], row_to_msg).map(|r| r.flatten().collect()).unwrap_or_default()
    }

    pub fn starred_messages(&self, limit: i64) -> Vec<Msg> {
        self.apply_star_sync();
        let c = self.c();
        let sql = format!("{SELECT_MSG} WHERE flags&2<>0 AND deleted=0 ORDER BY ts DESC LIMIT ?1");
        let mut st = match c.prepare(&sql) { Ok(s) => s, Err(_) => return vec![] };
        st.query_map([limit], row_to_msg).map(|r| r.flatten().collect()).unwrap_or_default()
    }

    pub fn set_deleted(&self, chat: &str, id: &str) {
        let _ = self.c().execute(
            "UPDATE messages SET deleted=1 WHERE chat=?1 AND id=?2",
            [chat, id],
        );
    }

    pub fn set_reaction(&self, chat: &str, id: &str, who: &str, emoji: &str) {
        let c = self.c();
        let cur: String = c
            .query_row("SELECT reactions FROM messages WHERE chat=?1 AND id=?2", [chat, id], |r| r.get(0))
            .unwrap_or_default();
        // Biçim: "kişi=emoji" satırları
        let mut lines: Vec<String> = cur
            .lines()
            .filter(|l| !l.starts_with(&format!("{who}=")))
            .map(str::to_owned)
            .collect();
        if !emoji.is_empty() {
            lines.push(format!("{who}={emoji}"));
        }
        let _ = c.execute(
            "UPDATE messages SET reactions=?3 WHERE chat=?1 AND id=?2",
            [chat, id, &lines.join("\n")],
        );
    }

    pub fn search_messages(&self, q: &str, limit: i64) -> Vec<Msg> {
        let needle = fold(q.trim());
        if needle.chars().count() < 2 { return vec![]; }
        let esc = needle.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
        let c = self.c();
        if needle.chars().count() >= 3 {
            let phrase = format!("\"{}\"", needle.replace('"', "\"\""));
            if let Ok(mut st) = c.prepare(&format!("{SELECT_MSG} WHERE rowid IN (SELECT rowid FROM msg_fts WHERE msg_fts MATCH ?1) AND deleted=0 AND chat NOT LIKE 'status@%' ORDER BY ts DESC LIMIT ?2")) {
                if let Ok(it) = st.query_map(params![phrase, limit], row_to_msg) { return it.flatten().collect(); }
            }
        }
        let mut st = match c.prepare(&format!("{SELECT_MSG} WHERE deleted=0 AND ftext LIKE ?1 ESCAPE '\\' AND chat NOT LIKE 'status@%' ORDER BY ts DESC LIMIT ?2")) {
            Ok(s) => s,
            Err(_) => return vec![],
        };
        st.query_map(params![format!("%{esc}%"), limit], row_to_msg).map(|it| it.flatten().collect()).unwrap_or_default()
    }

    /// Bu mesaj ve sonrasındaki mesaj sayısı (aramadan eski bir mesaja tek seferde gitmek için).
    /// Kişinin mesaj yazdığı en aktif gruplar (sohbet jid, ad).
    pub fn groups_of_person(&self, jid: &str, limit: i64) -> Vec<(String, String)> {
        let user = jid.split('@').next().unwrap_or("").split(':').next().unwrap_or("").to_string();
        let c = self.c();
        let mut st = match c.prepare(
            "SELECT m.chat, COALESCE(NULLIF(ch.name,''), m.chat) FROM messages m JOIN chats ch ON ch.jid=m.chat
             WHERE m.chat LIKE '%@g.us' AND m.from_me=0 AND (m.sender LIKE ?1 OR m.sender IN (SELECT lid||'@lid' FROM lid_map WHERE pn=?2))
             GROUP BY m.chat ORDER BY MAX(m.ts) DESC LIMIT ?3") { Ok(s) => s, Err(_) => return vec![] };
        st.query_map(params![format!("{user}@%"), user, limit], |r| Ok((r.get(0)?, r.get(1)?))).map(|it| it.flatten().collect()).unwrap_or_default()
    }

    pub fn count_from(&self, chat: &str, id: &str) -> i64 {
        let c = self.c();
        let ts: i64 = c.query_row("SELECT ts FROM messages WHERE chat=?1 AND id=?2", params![chat, id], |r| r.get(0)).unwrap_or(0);
        c.query_row("SELECT COUNT(*) FROM messages WHERE chat=?1 AND ts>=?2", params![chat, ts], |r| r.get(0)).unwrap_or(0)
    }
}

/// Arama için katlama: küçük harf + Türkçe karakterleri sadeleştir (1 karakter → 1 karakter).
pub fn fold(s: &str) -> String {
    s.chars().map(|c| match c {
        'İ' | 'I' | 'ı' => 'i',
        c => {
            let l = c.to_lowercase().next().unwrap_or(c);
            match l { 'ç' => 'c', 'ğ' => 'g', 'ö' => 'o', 'ş' => 's', 'ü' => 'u', 'â' => 'a', 'î' => 'i', 'û' => 'u', x => x }
        }
    }).collect()
}

const SELECT_MSG: &str = "SELECT chat,id,sender,sender_name,from_me,ts,kind,text,quoted_id,quoted_text,deleted,reactions,status,
    (raw IS NOT NULL AND kind IN ('image','video','audio','ptt','document','sticker')), media_path, quoted_sender, mentions_me, flags FROM messages";

fn row_to_msg(r: &rusqlite::Row) -> rusqlite::Result<Msg> {
    Ok(Msg {
        chat: r.get(0)?,
        id: r.get(1)?,
        sender: r.get(2)?,
        sender_name: r.get(3)?,
        from_me: r.get::<_, i64>(4)? != 0,
        ts: r.get(5)?,
        kind: r.get(6)?,
        text: r.get(7)?,
        quoted_id: r.get(8)?,
        quoted_text: r.get(9)?,
        deleted: r.get::<_, i64>(10)? != 0,
        reactions: r.get(11)?,
        status: r.get(12)?,
        has_media: r.get::<_, i64>(13)? != 0,
        media_path: r.get(14)?,
        quoted_sender: r.get(15)?,
        mentions_me: r.get::<_, i64>(16)? != 0,
        edited: r.get::<_, i64>(17)? & 1 != 0,
        starred: r.get::<_, i64>(17)? & 2 != 0,
        pinned: r.get::<_, i64>(17)? & 4 != 0,
    })
}

pub fn preview_of(m: &Msg) -> String {
    let t = match m.kind.as_str() {
        "image" => "Fotoğraf",
        "video" => "Video",
        "audio" | "ptt" => "Ses mesajı",
        "document" => "Belge",
        "sticker" => "Çıkartma",
        "poll" => "Anket",
        "location" => "Konum",
        "contact" => "Kişi",
        _ => "",
    };
    if m.deleted {
        return "Bu mesaj silindi".into();
    }
    match (t.is_empty(), m.text.is_empty()) {
        (true, _) => m.text.chars().take(120).collect(),
        (false, true) => t.into(),
        (false, false) => format!("{t} {}", m.text.chars().take(100).collect::<String>()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Db {
        let p = std::env::temp_dir().join(format!("aiwp-test-{}-{:?}.db", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_file(&p);
        Db::open(&p).unwrap()
    }
    fn msg(id: &str, text: &str, ts: i64) -> Msg {
        Msg { chat: "905550000001@s.whatsapp.net".into(), id: id.into(), sender: "905550000001@s.whatsapp.net".into(), sender_name: String::new(), from_me: false, ts,
            kind: "text".into(), text: text.into(), quoted_id: String::new(), quoted_text: String::new(), quoted_sender: String::new(), mentions_me: false, deleted: false,
            reactions: String::new(), status: 1, has_media: false, media_path: String::new(), edited: false, starred: false, pinned: false }
    }

    #[test]
    fn fold_turkish() {
        assert_eq!(fold("ÇALIŞIYORUM İĞÜŞÖ"), "caliSiyorum igusO".to_lowercase());
        assert_eq!(fold("Çığ"), "cig");
        assert_eq!(fold("ŞÖĞÜ İI ıi"), "sogu ii ii");
    }

    #[test]
    fn insert_is_idempotent_and_searchable() {
        let d = db();
        d.insert_message(&msg("A1", "Yarın toplantı var", 1000), b"raw", false);
        d.insert_message(&msg("A1", "Yarın toplantı var", 1000), b"raw", false);
        d.insert_message(&msg("A2", "Başka şey", 1001), b"raw2", false);
        assert_eq!(d.get_messages("905550000001@s.whatsapp.net", None, 50).len(), 2);
        // FTS (>=3 karakter) ve kısa LIKE araması, Türkçe harf duyarsız
        assert_eq!(d.search_messages("TOPLANTI", 10).len(), 1);
        assert_eq!(d.search_messages("toplanti", 10).len(), 1);
        assert_eq!(d.search_messages("yarın", 10).len(), 1);
        assert_eq!(d.search_messages("ba", 10).len(), 1);
        assert_eq!(d.search_messages("olmayan", 10).len(), 0);
    }

    #[test]
    fn group_ticks_need_every_member() {
        let d = db();
        let grp = "120363000000000001@g.us";
        d.set_group_members(grp, &[("111".into(), "111@s.whatsapp.net".into(), "111".into(), false), ("222".into(), "222@s.whatsapp.net".into(), "222".into(), false), ("999".into(), "999@s.whatsapp.net".into(), "999".into(), true)]);
        let me = ["999".to_string(), String::new()];
        assert_eq!(d.group_receipt(grp, "M1", "111", 3, 10, &me), 0, "tek kişi okuyunca durum yükselmemeli");
        assert_eq!(d.group_receipt(grp, "M1", "222", 2, 11, &me), 2, "biri okudu biri iletildi: herkese iletildi (çift gri)");
        assert_eq!(d.group_receipt(grp, "M1", "222", 3, 12, &me), 3, "herkes okuyunca mavi tik");
        assert_eq!(d.group_receipt(grp, "M2", "111", 2, 10, &me), 0);
        assert_eq!(d.group_receipt(grp, "M2", "222", 2, 10, &me), 2, "herkese iletilince çift tik");
        assert_eq!(d.group_receipt(grp, "M3", "999", 3, 10, &me), 0, "kendi makbuzumuz sayılmaz");
        let det = d.receipt_details(grp, "M1", &me);
        assert_eq!(det.len(), 2);
        assert!(det.iter().all(|(_, dl, rd)| *dl > 0 && *rd > 0));
    }
}
