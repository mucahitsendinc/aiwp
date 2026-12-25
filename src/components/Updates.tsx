import { useCallback, useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, fileUrl, fmtTime, formatPhone, on, phoneOf, type Channel, type ChannelMeta, type Msg, type StatusGroup } from "../api";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { tx } from "../i18n";

const seenKey = "aiwp.statusSeen";
const getSeen = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(seenKey) || "{}"); } catch { return {}; } };

const label = (n: string) => (/^\d{8,}$/.test(n) ? formatPhone(n) : n);

export function UpdatesPane({ active, connected, onChannel, onStatus, refreshKey }: { active: string; connected: boolean; onChannel: (c: Channel) => void; onStatus: (g: StatusGroup) => void; refreshKey: number }) {
  const [groups, setGroups] = useState<StatusGroup[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const seen = getSeen();

  const loadStatuses = useCallback(() => { api.listStatuses().then(setGroups).catch(() => {}); }, []);
  const loadChannels = useCallback(() => {
    if (!connected) return;
    setBusy(true); setErr("");
    api.listChannels().then(setChannels).catch((e) => setErr(String(e))).finally(() => setBusy(false));
  }, [connected]);
  useEffect(() => { loadStatuses(); }, [loadStatuses, refreshKey]);
  useEffect(() => { loadChannels(); }, [loadChannels]);
  useEffect(() => {
    const un = on("wa://status", loadStatuses);
    return () => { un.then((f) => f()); };
  }, [loadStatuses]);

  const ql = q.trim().toLowerCase();
  const gs = groups.filter((g) => !ql || g.name.toLowerCase().includes(ql));
  const cs = channels.filter((c) => !ql || c.name.toLowerCase().includes(ql));

  return (
    <aside className="sidebar updates">
      <header data-tauri-drag-region>
        <h2 data-tauri-drag-region>{tx("Güncellemeler")}</h2>
        <div className="hbtns"><button className="icon" title="Yenile" onClick={() => { loadStatuses(); loadChannels(); }}><Icon name="refresh" size={19} className={busy ? "spin" : ""} /></button></div>
      </header>
      <div className="search"><Icon name="search" size={17} /><input placeholder={tx("Ara")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="chatlist">
        <h3 className="up-h">{tx("Durum")}</h3>
        {gs.length === 0 ? <p className="muted up-empty">{tx("Kişilerin durum güncellemeleri burada görünür. Uygulama açıkken paylaşılan son 24 saatlik durumlar listelenir.")}</p> : (
          <div className="stories">
            {gs.map((g) => {
              const isSeen = (seen[g.sender] || 0) >= g.last_ts;
              return (
                <button key={g.sender} className={"story" + (isSeen ? " seen" : "")} onClick={() => onStatus(g)} title={label(g.name)}>
                  <span className="ring"><Avatar name={label(g.name)} id={g.sender} size={54} /></span>
                  <span className="sn">{label(g.name)}</span>
                  <small>{fmtTime(g.last_ts)}</small>
                </button>
              );
            })}
          </div>
        )}
        <h3 className="up-h">{tx("Kanallar")}</h3>
        {err && <p className="muted up-empty">{tx("Kanallar yüklenemedi:")} {err}</p>}
        {!err && busy && channels.length === 0 && <p className="muted up-empty">{tx("Yükleniyor…")}</p>}
        {cs.map((c) => <ChannelRow key={c.jid} c={c} active={c.jid === active} onClick={() => onChannel(c)} />)}
        {!err && !busy && channels.length === 0 && <p className="muted up-empty">{tx("Takip ettiğin kanal yok.")}</p>}
      </div>
    </aside>
  );
}

const compact = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(".0", "") + " Mn" : n >= 1e3 ? (n / 1e3).toFixed(1).replace(".0", "") + " B" : String(n));

function ChannelRow({ c, active, onClick }: { c: Channel; active: boolean; onClick: () => void }) {
  const [meta, setMeta] = useState<ChannelMeta | null>(null);
  useEffect(() => { let on = true; api.channelMeta(c.jid).then((m) => on && setMeta(m)).catch(() => {}); return () => { on = false; }; }, [c.jid]);
  const subs = meta?.subscribers || c.subscribers;
  return (
    <div className={"chat" + (active ? " active" : "")} onClick={onClick}>
      <Avatar name={c.name} id={c.jid} size={49} />
      <div className="meta">
        <div className="top"><span className="title">{c.name}</span>{c.last_ts > 0 && <span className="time">{fmtTime(c.last_ts)}</span>}</div>
        <div className="bottom"><span className="preview">{c.last_preview || (subs ? tx("{0} takipçi", compact(subs)) : tx("Kanal"))}</span>{c.unread > 0 && <span className="badge">{c.unread}</span>}</div>
      </div>
    </div>
  );
}

const STORY_MS = 5500;

export function StatusViewer({ group, name, onClose }: { group: StatusGroup; name: string; onClose: () => void }) {
  const [items, setItems] = useState<Msg[]>([]);
  const [i, setI] = useState(0);
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [paused, setPaused] = useState(false);
  const [pct, setPct] = useState(0);

  useEffect(() => { api.getStatuses(group.sender).then(setItems); }, [group.sender]);
  const m = items[i];
  useEffect(() => {
    if (!m) return;
    if (m.kind === "image" || m.kind === "video") {
      if (m.media_path) setPaths((s) => ({ ...s, [m.id]: m.media_path }));
      else api.download("status@broadcast", m.id).then((p) => setPaths((s) => ({ ...s, [m.id]: p }))).catch(() => setPaths((s) => ({ ...s, [m.id]: "!" })));
    }
    const seen = getSeen(); seen[group.sender] = Math.max(seen[group.sender] || 0, m.ts); localStorage.setItem(seenKey, JSON.stringify(seen));
  }, [m?.id]);
  const next = useCallback(() => setI((x) => { if (x + 1 >= items.length) { onClose(); return x; } return x + 1; }), [items.length, onClose]);
  const prev = () => setI((x) => Math.max(0, x - 1));
  const ready = !!m && (m.kind === "text" || m.kind === "other" || (paths[m.id] && paths[m.id] !== "!") || paths[m?.id] === "!");

  // video dışındaki öğeler için süre sayacı
  useEffect(() => {
    setPct(0);
    if (!m || paused || !ready || (m.kind === "video" && paths[m.id] !== "!")) return;
    const t0 = Date.now();
    const iv = setInterval(() => { const p = (Date.now() - t0) / STORY_MS; setPct(p * 100); if (p >= 1) { clearInterval(iv); next(); } }, 60);
    return () => clearInterval(iv);
  }, [m?.id, paused, ready]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); } else if (e.key === "ArrowRight") next(); else if (e.key === "ArrowLeft") prev();
      else if (e.key === " ") { e.preventDefault(); setPaused((p) => !p); }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [next, onClose]);

  const p = m ? paths[m.id] : "";
  return (
    <div className="viewer story-view" onClick={onClose}>
      <div className="sv-card" onClick={(e) => e.stopPropagation()} onMouseDown={() => setPaused(true)} onMouseUp={() => setPaused(false)}>
        <div className="sv-bars">{items.map((x, n) => <div key={x.id}><i style={{ width: n < i ? "100%" : n === i ? (m?.kind === "video" ? "100%" : pct + "%") : "0" }} /></div>)}</div>
        <div className="sv-head"><Avatar name={label(name)} id={group.sender} size={38} /><div><b>{label(name)}</b><small>{m ? fmtTime(m.ts) : ""}</small></div><button className="icon" onClick={onClose}><Icon name="x" size={22} /></button></div>
        <div className="sv-body">
          {!m ? <div className="vw-load"><Icon name="refresh" size={30} className="spin" /></div>
            : m.kind === "image" ? (p && p !== "!" ? <img src={fileUrl(p)} /> : <div className="vw-load">{p === "!" ? tx("Açılamadı") : <Icon name="refresh" size={30} className="spin" />}</div>)
            : m.kind === "video" ? (p && p !== "!" ? <video src={fileUrl(p)} autoPlay onEnded={next} onClick={(e) => e.stopPropagation()} /> : <div className="vw-load">{p === "!" ? tx("Açılamadı") : <Icon name="refresh" size={30} className="spin" />}</div>)
            : <div className="sv-text">{m.text || tx("Bu durum görüntülenemiyor")}</div>}
          {m && m.text && (m.kind === "image" || m.kind === "video") && <div className="vw-cap">{m.text}</div>}
          {i > 0 && <button className="vw-nav l" onClick={prev}><Icon name="down" size={26} style={{ transform: "rotate(90deg)" }} /></button>}
          {items.length > 0 && <button className="vw-nav r" onClick={next}><Icon name="down" size={26} style={{ transform: "rotate(-90deg)" }} /></button>}
        </div>
      </div>
    </div>
  );
}

const COLORS = ["#128c7e", "#1d4ed8", "#7c3aed", "#be185d", "#b45309", "#374151"];

export function UpdatesHome({ mine, me, onView, onPosted }: { mine: StatusGroup | null; me: string; onView: (g: StatusGroup) => void; onPosted: () => void }) {
  const [mode, setMode] = useState<"" | "text" | "image">("");
  const [text, setText] = useState("");
  const [color, setColor] = useState(0);
  const [file, setFile] = useState("");
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const close = () => { setMode(""); setText(""); setFile(""); setCaption(""); setErr(""); };
  const pickImage = async () => {
    const p = await openDialog({ multiple: false, filters: [{ name: tx("Görsel"), extensions: ["png", "jpg", "jpeg", "webp"] }] });
    if (typeof p === "string") { setFile(p); setMode("image"); }
  };
  const send = async () => {
    setBusy(true); setErr("");
    try {
      if (mode === "text") await api.postStatusText(text.trim(), 0xff000000 | parseInt(COLORS[color].slice(1), 16));
      else await api.postStatusImage(file, caption);
      close(); setToast(tx("Durum paylaşıldı")); setTimeout(() => setToast(""), 2500); onPosted();
    } catch (e) { setErr(String(e)); } finally { setBusy(false); }
  };
  return (
    <section className="chatview upd-home" data-tauri-drag-region>
      <div className="uh-in">
        <h2>Durumum</h2>
        <div className="uh-card">
          <button className="uh-me" onClick={() => mine && onView(mine)} disabled={!mine}>
            <span className={"ring" + (mine ? "" : " none")}><Avatar name="Ben" id={phoneOf(me) + "@s.whatsapp.net"} size={52} /></span>
            <span className="uh-t"><b>Durumum</b><small>{mine ? tx("{0} güncelleme · {1}", mine.count, fmtTime(mine.last_ts)) : tx("Henüz durum paylaşmadın")}</small></span>
          </button>
          <button className="round" title={tx("Fotoğraf durumu")} onClick={pickImage}><Icon name="image" size={20} /></button>
          <button className="round" title={tx("Yazı durumu")} onClick={() => setMode("text")}><Icon name="newchat" size={20} /></button>
        </div>
        <p className="uh-note"><Icon name="lock" size={12} /> {tx("Durumların uçtan uca şifrelidir. Güncellemeler 24 saat sonra kaybolur ve rehberindeki kayıtlı kişilere gider.")}</p>
        {toast && <div className="uh-toast">{toast}</div>}
      </div>
      {mode && (
        <div className="modal" onClick={close}>
          <div className="modal-card small" onClick={(e) => e.stopPropagation()}>
            <header><h2>{mode === "text" ? tx("Yazı durumu") : tx("Fotoğraf durumu")}</h2><button className="icon" onClick={close}><Icon name="x" size={20} /></button></header>
            {mode === "text" ? (
              <>
                <div className="st-text" style={{ background: COLORS[color] }}><textarea autoFocus placeholder={tx("Bir durum yaz")} value={text} maxLength={700} onChange={(e) => setText(e.target.value)} /></div>
                <div className="st-colors">{COLORS.map((c, i) => <button key={c} className={i === color ? "on" : ""} style={{ background: c }} onClick={() => setColor(i)} />)}</div>
              </>
            ) : (
              <>
                <img className="st-prev" src={fileUrl(file)} />
                <input className="st-cap" placeholder={tx("Başlık ekle (isteğe bağlı)")} value={caption} onChange={(e) => setCaption(e.target.value)} />
              </>
            )}
            {err && <div className="ip-err">{err}</div>}
            <button className="btnp" disabled={busy || (mode === "text" && !text.trim())} onClick={send}>{busy ? tx("Gönderiliyor…") : tx("Paylaş")}</button>
          </div>
        </div>
      )}
    </section>
  );
}
