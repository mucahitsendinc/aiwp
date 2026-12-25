//! Sesli aramalar (1:1): whatsapp-rust VoIP modülü + cpal ile mikrofon/hoparlör.
//! Ses biçimi: 16 kHz mono i16, 960 örnek (60 ms) çerçeveler.
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use tauri::{AppHandle, Emitter};
use whatsapp_rust::voip::{AudioSink, AudioSource, CallHandle};
use whatsapp_rust::wacore::types::call::{CallAction, IncomingCall};

use crate::wa::AppState;

const RATE: u32 = 16_000;
const FRAME: usize = 960;

struct Active {
    handle: Arc<CallHandle>,
    stop: Arc<AtomicBool>,
    call_id: String,
}

static ACTIVE: Mutex<Option<Active>> = Mutex::new(None);
static PENDING: Mutex<Option<HashMap<String, IncomingCall>>> = Mutex::new(None);

struct Mic(async_channel::Receiver<Vec<i16>>);
impl AudioSource for Mic { fn frames(&self) -> async_channel::Receiver<Vec<i16>> { self.0.clone() } }
struct Spk(async_channel::Sender<Vec<i16>>);
impl AudioSink for Spk { fn playout(&self) -> async_channel::Sender<Vec<i16>> { self.0.clone() } }

/// Mikrofon + hoparlör akışlarını ayrı bir iş parçacığında tutar (cpal akışları Send değildir).
fn start_audio(stop: Arc<AtomicBool>) -> Result<(Mic, Spk), String> {
    let (mic_tx, mic_rx) = async_channel::bounded::<Vec<i16>>(32);
    let (spk_tx, spk_rx) = async_channel::bounded::<Vec<i16>>(64);
    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();
    let queue: Arc<Mutex<VecDeque<f32>>> = Arc::new(Mutex::new(VecDeque::new()));

    // Gelen sesi (16 kHz) kuyruğa al.
    {
        let q = queue.clone(); let stop = stop.clone();
        std::thread::spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                match spk_rx.recv_blocking() {
                    Ok(f) => { let mut g = q.lock().unwrap(); if g.len() < RATE as usize * 2 { g.extend(f.iter().map(|s| *s as f32 / 32768.0)); } }
                    Err(_) => break,
                }
            }
        });
    }

    std::thread::spawn(move || {
        let host = cpal::default_host();
        let res = (|| -> Result<(cpal::Stream, cpal::Stream), String> {
            let inp = host.default_input_device().ok_or("Mikrofon bulunamadı")?;
            let out = host.default_output_device().ok_or("Hoparlör bulunamadı")?;
            let icfg = inp.default_input_config().map_err(|e| format!("Mikrofon ayarı: {e}"))?;
            let ocfg = out.default_output_config().map_err(|e| format!("Hoparlör ayarı: {e}"))?;
            let (irate, ich) = (icfg.sample_rate().0 as f64, icfg.channels() as usize);
            let (orate, och) = (ocfg.sample_rate().0 as f64, ocfg.channels() as usize);

            // Mikrofon: kanalları ortala, 16 kHz'e doğrusal yeniden örnekle, 960'lık çerçevelere böl.
            let mut acc: Vec<f32> = Vec::new();
            let mut phase = 0f64;
            let step = irate / RATE as f64;
            let tx = mic_tx.clone();
            let mut push = move |mono: &[f32]| {
                for &s in mono {
                    acc.push(s);
                }
                // yeniden örnekle
                let mut outv: Vec<i16> = Vec::new();
                while (phase as usize) + 1 < acc.len() {
                    let i = phase as usize; let fr = (phase - i as f64) as f32;
                    let v = acc[i] * (1.0 - fr) + acc[i + 1] * fr;
                    outv.push((v.clamp(-1.0, 1.0) * 32767.0) as i16);
                    phase += step;
                }
                let drop_n = (phase as usize).min(acc.len());
                acc.drain(..drop_n); phase -= drop_n as f64;
                // çerçevele
                static BUF: Mutex<Vec<i16>> = Mutex::new(Vec::new());
                let mut b = BUF.lock().unwrap(); b.extend(outv);
                while b.len() >= FRAME { let f: Vec<i16> = b.drain(..FRAME).collect(); let _ = tx.try_send(f); }
            };
            let err_fn = |e| eprintln!("mikrofon akış hatası: {e}");
            let istream = match icfg.sample_format() {
                cpal::SampleFormat::F32 => inp.build_input_stream(&icfg.clone().into(), move |d: &[f32], _| {
                    let mono: Vec<f32> = d.chunks(ich).map(|c| c.iter().sum::<f32>() / ich as f32).collect(); push(&mono);
                }, err_fn, None),
                cpal::SampleFormat::I16 => inp.build_input_stream(&icfg.clone().into(), move |d: &[i16], _| {
                    let mono: Vec<f32> = d.chunks(ich).map(|c| c.iter().map(|s| *s as f32 / 32768.0).sum::<f32>() / ich as f32).collect(); push(&mono);
                }, err_fn, None),
                f => return Err(format!("Desteklenmeyen mikrofon biçimi: {f:?}")),
            }.map_err(|e| format!("Mikrofon açılamadı (izin verilmemiş olabilir): {e}"))?;

            // Hoparlör: 16 kHz kuyruğu cihaz hızına doğrusal çıkar.
            let q = queue.clone();
            let ostep = RATE as f64 / orate;
            let mut pos = 0f64; let mut last = 0f32;
            let ostream = match ocfg.sample_format() {
                cpal::SampleFormat::F32 => out.build_output_stream(&ocfg.clone().into(), move |d: &mut [f32], _| {
                    let mut g = q.lock().unwrap();
                    for fr in d.chunks_mut(och) {
                        let a = last; let b = g.front().copied().unwrap_or(a);
                        let v = a + (b - a) * pos as f32;
                        pos += ostep; while pos >= 1.0 { pos -= 1.0; last = g.pop_front().unwrap_or(last); }
                        for x in fr.iter_mut() { *x = v; }
                    }
                }, |e| eprintln!("hoparlör akış hatası: {e}"), None),
                f => return Err(format!("Desteklenmeyen hoparlör biçimi: {f:?}")),
            }.map_err(|e| format!("Hoparlör açılamadı: {e}"))?;
            let _ = orate;
            istream.play().map_err(|e| e.to_string())?; ostream.play().map_err(|e| e.to_string())?;
            Ok((istream, ostream))
        })();
        match res {
            Ok(streams) => {
                let _ = ready_tx.send(Ok(()));
                while !stop.load(Ordering::Relaxed) { std::thread::sleep(Duration::from_millis(150)); }
                drop(streams);
            }
            Err(e) => { let _ = ready_tx.send(Err(e)); }
        }
    });
    match ready_rx.recv_timeout(Duration::from_secs(8)) {
        Ok(Ok(())) => Ok((Mic(mic_rx), Spk(spk_tx))),
        Ok(Err(e)) => { Err(e) }
        Err(_) => Err("Ses aygıtı başlatılamadı".into()),
    }
}

fn emit(app: &AppHandle, v: serde_json::Value) { let _ = app.emit("wa://call", v); }

/// Aramayı izle: durumu arayüze bildir, bitince temizle.
fn watch(app: AppHandle, call_id: String, peer: String, outgoing: bool) {
    tauri::async_runtime::spawn(async move {
        let started = Instant::now();
        let mut last = String::new();
        let mut connected_at: Option<Instant> = None;
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let (phase, media, muted) = {
                let g = ACTIVE.lock().unwrap();
                match g.as_ref() {
                    Some(a) if a.call_id == call_id => (a.handle.phase(), a.handle.media_connected(), a.handle.is_muted()),
                    _ => { emit(&app, serde_json::json!({"kind": "ended", "call_id": call_id, "reason": "ended"})); return; }
                }
            };
            use whatsapp_rust::wacore::voip_control::CallPhase as P;
            let name = match phase { Some(P::Calling) => "calling", Some(P::Ringing) => "ringing", Some(P::Connecting) => "connecting", Some(P::Active) => "active", Some(P::Ended) => "ended", _ => if media { "active" } else { "connecting" } };
            if (name == "active" || media) && connected_at.is_none() { connected_at = Some(Instant::now()); }
            let secs = connected_at.map(|t| t.elapsed().as_secs()).unwrap_or(0);
            let key = format!("{name}|{muted}|{}", secs);
            if key != last {
                last = key;
                emit(&app, serde_json::json!({"kind": "state", "call_id": call_id, "peer": peer, "phase": if media && name != "ended" { "active" } else { name }, "muted": muted, "secs": secs, "outgoing": outgoing}));
            }
            if name == "ended" || (outgoing && connected_at.is_none() && started.elapsed() > Duration::from_secs(75)) {
                end_active(&call_id, false).await;
                emit(&app, serde_json::json!({"kind": "ended", "call_id": call_id, "reason": if connected_at.is_some() { "ended" } else { "unanswered" }}));
                return;
            }
        }
    });
}

async fn end_active(call_id: &str, notify: bool) {
    let a = { let mut g = ACTIVE.lock().unwrap(); if g.as_ref().map(|a| a.call_id == call_id).unwrap_or(false) { g.take() } else { None } };
    if let Some(a) = a {
        a.stop.store(true, Ordering::Relaxed);
        if notify { let _ = a.handle.terminate().await; } else { a.handle.hangup_local().await; }
    }
}

pub fn on_incoming(app: &AppHandle, state: &AppState, c: IncomingCall) {
    if let CallAction::Offer { call_id, is_video, group_jid, .. } = &c.action {
        if group_jid.is_some() { return; }
        let from = c.from.to_string();
        let busy = ACTIVE.lock().unwrap().is_some();
        let call_id = call_id.clone(); let is_video = *is_video;
        PENDING.lock().unwrap().get_or_insert_with(HashMap::new).insert(call_id.clone(), c);
        emit(app, serde_json::json!({"kind": "incoming", "call_id": call_id, "from": from, "name": crate::wa::label_of(state, &from), "video": is_video, "busy": busy}));
    }
}

#[tauri::command]
pub async fn call_accept(app: AppHandle, st: tauri::State<'_, Arc<AppState>>, call_id: String) -> Result<(), String> {
    let inc = PENDING.lock().unwrap().as_mut().and_then(|m| m.remove(&call_id)).ok_or("Arama artık yok")?;
    if ACTIVE.lock().unwrap().is_some() { return Err("Zaten bir aramadasın".into()); }
    let client = st.client()?;
    let stop = Arc::new(AtomicBool::new(false));
    let (mic, spk) = start_audio(stop.clone())?;
    let h = client.voip().accept(&inc).audio_opus(mic, spk).start().await.map_err(|e| { stop.store(true, Ordering::Relaxed); format!("Arama kabul edilemedi: {e}") })?;
    let peer = inc.from.to_string();
    *ACTIVE.lock().unwrap() = Some(Active { handle: Arc::new(h), stop, call_id: call_id.clone() });
    watch(app, call_id, peer, false);
    Ok(())
}

#[tauri::command]
pub async fn call_reject(st: tauri::State<'_, Arc<AppState>>, call_id: String) -> Result<(), String> {
    let inc = PENDING.lock().unwrap().as_mut().and_then(|m| m.remove(&call_id));
    if let (Some(inc), Ok(client)) = (inc, st.client()) { let _ = client.voip().reject(&inc).await; }
    Ok(())
}

#[tauri::command]
pub async fn call_start(app: AppHandle, st: tauri::State<'_, Arc<AppState>>, chat: String) -> Result<String, String> {
    if ACTIVE.lock().unwrap().is_some() { return Err("Zaten bir aramadasın".into()); }
    if chat.ends_with("@g.us") { return Err("Grup aramaları desteklenmiyor".into()); }
    let client = st.client()?;
    let peer: whatsapp_rust::Jid = chat.parse().map_err(|_| "Geçersiz kişi".to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    let (mic, spk) = start_audio(stop.clone())?;
    let h = client.voip().call(&peer).audio_opus(mic, spk).start().await.map_err(|e| { stop.store(true, Ordering::Relaxed); format!("Arama başlatılamadı: {e}") })?;
    let call_id = h.call_id().to_string();
    *ACTIVE.lock().unwrap() = Some(Active { handle: Arc::new(h), stop, call_id: call_id.clone() });
    watch(app, call_id.clone(), chat, true);
    Ok(call_id)
}

#[tauri::command]
pub async fn call_hangup(call_id: String) -> Result<(), String> { end_active(&call_id, true).await; Ok(()) }

#[tauri::command]
pub async fn call_mute(call_id: String, muted: bool) -> Result<(), String> {
    let h = { ACTIVE.lock().unwrap().as_ref().filter(|a| a.call_id == call_id).map(|a| a.handle.clone()) };
    if let Some(h) = h { h.set_muted(muted).await.map_err(|e| e.to_string())?; }
    Ok(())
}
