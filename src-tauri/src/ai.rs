//! AI sağlayıcı katmanı. Üç tür:
//!  - `openai`    : OpenAI uyumlu uç (OpenAI, DeepSeek, Ollama/LM Studio/yerel gateway…)
//!  - `anthropic` : Claude API
//!  - `cli`       : bilgisayardaki komut satırı ajanı (claude, codex…) — istem stdin'den verilir
//! Çıktı akış olarak `ai://chunk` olaylarıyla arayüze gider.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Provider {
    pub id: String,
    pub name: String,
    /// openai | anthropic | cli
    pub kind: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
    /// cli türü için: çalıştırılacak komut, ör. `claude -p` veya `codex exec -`
    #[serde(default)]
    pub command: String,
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct AiConfig {
    pub providers: Vec<Provider>,
    pub active: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ChatMsg {
    pub role: String,
    pub content: String,
    /// Eklenen resim dosyaları (yerel yollar); görüntü destekleyen sağlayıcılara gönderilir.
    #[serde(default)]
    pub images: Vec<String>,
}

/// Resmi en uzun kenarı 1568 px olacak şekilde küçültüp JPEG base64 yapar.
fn image_b64(path: &str) -> Option<String> {
    use base64::Engine;
    let img = image::open(path).ok()?;
    let img = if img.width().max(img.height()) > 1568 { img.thumbnail(1568, 1568) } else { img };
    let mut buf = std::io::Cursor::new(Vec::new());
    img.to_rgb8().write_to(&mut buf, image::ImageFormat::Jpeg).ok()?;
    Some(base64::engine::general_purpose::STANDARD.encode(buf.into_inner()))
}

/// Çalışan isteklerin iptali için.
#[derive(Default)]
pub struct Running(pub Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>);

fn emit(app: &AppHandle, req: &str, kind: &str, text: &str) {
    let _ = app.emit(
        "ai://chunk",
        serde_json::json!({ "req": req, "kind": kind, "text": text }),
    );
}

pub async fn run(
    app: AppHandle,
    req: String,
    p: Provider,
    system: String,
    messages: Vec<ChatMsg>,
) -> Result<String, String> {
    let res = match p.kind.as_str() {
        "openai" => run_openai(&app, &req, &p, &system, &messages).await,
        "anthropic" => run_anthropic(&app, &req, &p, &system, &messages).await,
        "cli" => run_cli(&app, &req, &p, &system, &messages).await,
        k => Err(format!("Bilinmeyen sağlayıcı türü: {k}")),
    };
    match &res {
        Ok(_) => emit(&app, &req, "done", ""),
        Err(e) => emit(&app, &req, "error", e),
    }
    res
}

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .unwrap_or_default()
}

/// Parça sınırında bölünen çok baytlı (Türkçe vb.) karakterleri bir sonraki parçaya taşıyarak çözer.
fn decode_utf8(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut out = String::new();
    loop {
        match std::str::from_utf8(pending) {
            Ok(v) => { out.push_str(v); pending.clear(); break; }
            Err(e) => {
                let ok = e.valid_up_to();
                out.push_str(std::str::from_utf8(&pending[..ok]).unwrap_or(""));
                match e.error_len() {
                    None => { pending.drain(..ok); break; } // eksik kuyruk: sonraki parçayı bekle
                    Some(n) => { out.push('\u{FFFD}'); pending.drain(..ok + n); }
                }
            }
        }
    }
    out
}

/// SSE satırlarını ayrıştırıp `data:` yüklerini verir.
async fn sse<F: FnMut(&str)>(resp: reqwest::Response, mut on_data: F) -> Result<(), String> {
    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut pend: Vec<u8> = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        buf.push_str(&decode_utf8(&mut pend, &chunk));
        while let Some(i) = buf.find('\n') {
            let line: String = buf.drain(..=i).collect();
            if let Some(d) = line.trim().strip_prefix("data:") {
                on_data(d.trim());
            }
        }
    }
    Ok(())
}

async fn run_openai(app: &AppHandle, req: &str, p: &Provider, system: &str, msgs: &[ChatMsg]) -> Result<String, String> {
    let base = if p.base_url.is_empty() { "https://api.openai.com/v1" } else { p.base_url.trim_end_matches('/') };
    let mut m = vec![];
    if !system.is_empty() {
        m.push(serde_json::json!({"role":"system","content":system}));
    }
    for x in msgs {
        if x.images.is_empty() {
            m.push(serde_json::json!({"role":x.role,"content":x.content}));
        } else {
            let mut parts = vec![serde_json::json!({"type":"text","text":x.content})];
            for im in &x.images {
                if let Some(b) = image_b64(im) { parts.push(serde_json::json!({"type":"image_url","image_url":{"url":format!("data:image/jpeg;base64,{b}")}})); }
            }
            m.push(serde_json::json!({"role":x.role,"content":parts}));
        }
    }
    let mut rb = http()
        .post(format!("{base}/chat/completions"))
        .json(&serde_json::json!({"model":p.model,"messages":m,"stream":true}));
    if !p.api_key.is_empty() {
        rb = rb.bearer_auth(&p.api_key);
    }
    let resp = rb.send().await.map_err(|e| format!("Bağlantı hatası: {e}"))?;
    if !resp.status().is_success() {
        let s = resp.status();
        return Err(format!("{s}: {}", resp.text().await.unwrap_or_default()));
    }
    let mut full = String::new();
    sse(resp, |d| {
        if d == "[DONE]" {
            return;
        }
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(d) {
            if let Some(t) = v["choices"][0]["delta"]["content"].as_str() {
                full.push_str(t);
                emit(app, req, "delta", t);
            }
        }
    })
    .await?;
    Ok(full)
}

async fn run_anthropic(app: &AppHandle, req: &str, p: &Provider, system: &str, msgs: &[ChatMsg]) -> Result<String, String> {
    let base = if p.base_url.is_empty() { "https://api.anthropic.com" } else { p.base_url.trim_end_matches('/') };
    let m: Vec<_> = msgs.iter().map(|x| {
        if x.images.is_empty() { return serde_json::json!({"role":x.role,"content":x.content}); }
        let mut parts: Vec<serde_json::Value> = x.images.iter().filter_map(|im| image_b64(im)).map(|b| serde_json::json!({"type":"image","source":{"type":"base64","media_type":"image/jpeg","data":b}})).collect();
        parts.push(serde_json::json!({"type":"text","text":x.content}));
        serde_json::json!({"role":x.role,"content":parts})
    }).collect();
    let resp = http()
        .post(format!("{base}/v1/messages"))
        .header("x-api-key", &p.api_key)
        .header("anthropic-version", "2023-06-01")
        .json(&serde_json::json!({"model":p.model,"max_tokens":4096,"system":system,"messages":m,"stream":true}))
        .send()
        .await
        .map_err(|e| format!("Bağlantı hatası: {e}"))?;
    if !resp.status().is_success() {
        let s = resp.status();
        return Err(format!("{s}: {}", resp.text().await.unwrap_or_default()));
    }
    let mut full = String::new();
    sse(resp, |d| {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(d) {
            if v["type"] == "content_block_delta" {
                if let Some(t) = v["delta"]["text"].as_str() {
                    full.push_str(t);
                    emit(app, req, "delta", t);
                }
            }
        }
    })
    .await?;
    Ok(full)
}

/// `claude -p`, `codex exec -` gibi komutlar: istem stdin'e yazılır, stdout akıtılır.
async fn run_cli(app: &AppHandle, req: &str, p: &Provider, system: &str, msgs: &[ChatMsg]) -> Result<String, String> {
    let parts = shell_words(&p.command);
    let (bin, args) = parts.split_first().ok_or("Komut boş")?;
    let mut prompt = String::new();
    if !system.is_empty() {
        prompt.push_str(system);
        prompt.push_str("\n\n");
    }
    for x in msgs {
        prompt.push_str(&format!("[{}]\n{}\n", x.role, x.content));
        if !x.images.is_empty() {
            prompt.push_str("Ekli resim dosyaları (dosya okuma aracınla aç ve incele):\n");
            for im in &x.images { prompt.push_str(&format!("- {im}\n")); }
        }
        prompt.push('\n');
    }
    // macOS'ta GUI uygulamalarının PATH'i dardır; yaygın dizinleri ekle.
    let path = format!(
        "{}:/usr/local/bin:/opt/homebrew/bin:{}/.local/bin:{}/.cargo/bin",
        std::env::var("PATH").unwrap_or_default(),
        std::env::var("HOME").unwrap_or_default(),
        std::env::var("HOME").unwrap_or_default()
    );
    let mut child = Command::new(bin)
        .args(args)
        .env("PATH", path)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("'{bin}' başlatılamadı: {e}"))?;
    if let Some(mut si) = child.stdin.take() {
        let _ = si.write_all(prompt.as_bytes()).await;
    }
    let mut out = child.stdout.take().ok_or("stdout yok")?;
    let mut err = child.stderr.take().ok_or("stderr yok")?;
    let mut full = String::new();
    let mut buf = [0u8; 2048];
    let mut pend: Vec<u8> = Vec::new();
    loop {
        let n = out.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        let t = decode_utf8(&mut pend, &buf[..n]);
        if t.is_empty() { continue; }
        full.push_str(&t);
        emit(app, req, "delta", &t);
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if !status.success() {
        let mut e = String::new();
        let _ = err.read_to_string(&mut e).await;
        return Err(format!("Komut hata ile bitti ({status}): {}", e.trim()));
    }
    Ok(full)
}

/// Basit tırnak destekli komut ayrıştırıcı.
fn shell_words(s: &str) -> Vec<String> {
    let (mut out, mut cur, mut q) = (vec![], String::new(), None::<char>);
    for c in s.chars() {
        match (q, c) {
            (Some(x), c) if c == x => q = None,
            (Some(_), c) => cur.push(c),
            (None, '"' | '\'') => q = Some(c),
            (None, c) if c.is_whitespace() => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            (None, c) => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Bilgisayarda kurulu bilinen ajan CLI'larını bulur.
pub async fn detect_cli() -> Vec<Provider> {
    let candidates = [
        ("claude", "Claude Code", "claude -p"),
        ("codex", "Codex", "codex exec -"),
        ("gemini", "Gemini CLI", "gemini -p"),
    ];
    let mut found = vec![];
    for (bin, name, cmd) in candidates {
        let ok = Command::new("/bin/sh")
            .args(["-lc", &format!("command -v {bin}")])
            .output()
            .await
            .map(|o| o.status.success())
            .unwrap_or(false);
        if ok {
            found.push(Provider {
                id: format!("cli-{bin}"),
                name: name.into(),
                kind: "cli".into(),
                command: cmd.into(),
                ..Default::default()
            });
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::decode_utf8;
    #[test]
    fn utf8_split_across_chunks() {
        let t = "Çalışıyorum ğüşiöı İĞÜŞ 😀 tamam";
        for n in 1..6 {
            let (mut p, mut o) = (Vec::new(), String::new());
            for c in t.as_bytes().chunks(n) { o.push_str(&decode_utf8(&mut p, c)); }
            assert_eq!(o, t, "parça boyutu {n}");
        }
    }
}
