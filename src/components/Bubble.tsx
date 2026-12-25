import { memo, useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, on, fileUrl, fmtClock, parseReactions, type Msg, type PollOpt, type PollState } from "../api";
import { Avatar } from "./Avatar";
import { Hl, useSearchTerm } from "../search";
import { Icon, Play, Ticks } from "./Icon";
import { VoicePlayer } from "./VoicePlayer";
import { LinkCard, firstUrl } from "./LinkCard";
import { tx } from "../i18n";
import { copyImage } from "../clip";

const NAME_COLORS = ["#53bdeb", "#e5a95a", "#ff7eb6", "#a78bfa", "#6ee7b7", "#fca5a5", "#facc15", "#7dd3fc", "#f0abfc", "#86efac"];
export const nameColor = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return NAME_COLORS[h % NAME_COLORS.length]; };

function Linkified({ text }: { text: string }) {
  const q = useSearchTerm();
  // @etiketler: \uE000rakamlar\uE001@Ad\uE002 biçiminde işaretlenir; mavi ve tıklanabilir
  if (text.includes("\uE000")) {
    const segs = text.split(/(\uE000\d+\uE001[^\uE002]*\uE002)/g);
    return <>{segs.map((sg, i) => {
      const mt = sg.match(/^\uE000(\d+)\uE001([^\uE002]*)\uE002$/);
      if (!mt) return <Linkified key={i} text={sg} />;
      return <span key={i} className="mention" title={tx("Mesaj gönder")} onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent("open-mention", { detail: { digits: mt[1] } })); }}>{mt[2]}</span>;
    })}</>;
  }
  const parts = text.split(/(https?:\/\/[^\s<>]+|www\.[^\s<>]+|(?<![@\w.\-\/])(?:[a-z0-9][a-z0-9\-]*\.)+(?:com|net|org|edu|gov|info|biz|io|co|me|app|dev|ai|xyz|shop|store|online|site|tr|de|uk|us|eu|ru|nl|fr|it|es)(?:\.[a-z]{2})?(?![\w@\-])(?:\/[^\s<>]*)?)/gi);
  return (
    <>
      {parts.map((p, i) => {
        if (i % 2 === 0) return q ? <Hl key={i} text={p} q={q} /> : p;
        const trail = p.match(/[.,;:!?)]+$/)?.[0] || "";
        const url = trail ? p.slice(0, -trail.length) : p;
        return (
          <span key={i}>
            <a href={url} className="lnk" onClick={(e) => { e.preventDefault(); openUrl(url.startsWith("http") ? url : "https://" + url).catch(() => {}); }}>{q ? <Hl text={url} q={q} /> : url}</a>{trail}
          </span>
        );
      })}
    </>
  );
}

function ContactCards({ text }: { text: string }) {
  return <div className="ccards">{text.split("\n\n").map((blk, i) => {
    const [name, ...tels] = blk.split("\n");
    return (
      <div key={i} className="ccard" style={{ cursor: "pointer" }} onClick={(e) => {
        e.stopPropagation();
        const d = (tels[0] || "").replace(/\D/g, "");
        if (d.length >= 7) window.dispatchEvent(new CustomEvent("open-mention", { detail: { digits: d } }));
        else window.dispatchEvent(new CustomEvent("toast", { detail: tx("Bu eski mesajda numara kayıtlı değil") }));
      }}>
        <div className="cc-head">{(() => { const d = (tels[0] || "").replace(/\D/g, ""); return d.length >= 7 ? <Avatar name={name || tx("Kişi")} id={d + "@s.whatsapp.net"} size={36} /> : <span className="cc-av"><Icon name="user" size={18} /></span>; })()}<b>{name || tx("Kişi")}</b></div>
        {tels.map((tel) => {
          const d = tel.replace(/\D/g, "");
          return <div key={tel} className="cc-tel"><span onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(tel); window.dispatchEvent(new CustomEvent("toast", { detail: tx("Numara kopyalandı") })); }} title={tx("Kopyala")}>{tel}</span>
            {d.length >= 7 && <button onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent("open-mention", { detail: { digits: d } })); }}>{tx("Mesaj gönder")}</button>}</div>;
        })}
      </div>
    );
  })}</div>;
}

function Media({ m, avatarJid, avatarName }: { m: Msg; avatarJid: string; avatarName: string }) {
  const [path, setPath] = useState(m.media_path);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [visible, setVisible] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const auto = m.kind !== "document";
  const load = async (openAfter = false) => {
    if (busy) return;
    setBusy(true); setErr("");
    try { const p = await api.download(m.chat, m.id); setPath(p); if (openAfter) api.openFile(p).catch((e) => setErr(String(e))); } catch (e) { setErr(String(e)); }
    setBusy(false);
  };
  useEffect(() => { setPath(m.media_path); }, [m.media_path]);
  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { setVisible(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => { if (auto && visible && !path && m.has_media && !err) load(); /* eslint-disable-next-line */ }, [visible, m.id]);

  if (!m.has_media && !path) return null;
  if (!path) {
    const label = ({ video: tx("Video"), document: tx("Belge"), image: tx("Fotoğraf"), sticker: tx("Çıkartma"), ptt: tx("Ses mesajı"), audio: tx("Ses") } as Record<string, string>)[m.kind] || tx("Dosya");
    if (auto && !err) {
      const big = m.kind === "video" || m.kind === "image";
      return <div ref={holder} className={"mediaload" + (big ? " big" : "") + (m.kind === "sticker" ? " stk" : "")}><Icon name="refresh" size={22} className="spin" /></div>;
    }
    return (
      <div ref={holder}>
        <button className={"dl" + (m.kind === "ptt" || m.kind === "audio" ? " slim" : "")} onClick={() => load(m.kind === "document")} disabled={busy}>
          <Icon name={busy ? "refresh" : "download"} size={18} className={busy ? "spin" : ""} />
          <span>{busy ? tx("İndiriliyor…") : err ? tx("Tekrar dene") : label}</span>
        </button>
      </div>
    );
  }
  const url = fileUrl(path);
  if (m.kind === "image") return <ThumbImg path={path} onClick={() => window.dispatchEvent(new CustomEvent("viewer", { detail: { id: m.id } }))} />;
  if (m.kind === "sticker") return <img className="sticker" src={url} draggable={false} loading="lazy" decoding="async" />;
  if (m.kind === "video") return <VideoPoster m={m} url={url} />;
  if (m.kind === "audio" || m.kind === "ptt") return <VoicePlayer src={url} id={m.id} ptt={m.kind === "ptt"} fromMe={m.from_me} avatarJid={avatarJid} avatarName={avatarName} />;
  const name = (m.kind === "document" && m.text.trim() && !m.text.includes("\n") ? m.text.trim() : path.split(/[\\/]/).pop()) || tx("Dosya");
  return (
    <button className="filecard" onClick={() => { setErr(""); api.openFile(path).catch((e) => setErr(String(e))); }}>
      <Icon name="file" size={28} /><div><b>{name}</b><small>{err ? tx("Açılamadı:") + err : tx("Açmak için tıkla")}</small></div>
    </button>
  );
}

function VideoPoster({ m, url }: { m: Msg; url: string }) {
  const [dur, setDur] = useState(0);
  const open = () => window.dispatchEvent(new CustomEvent("viewer", { detail: { id: m.id } }));
  const t = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  return (
    <div className="vposter" onClick={open}>
      <video className="media" src={url + "#t=0.1"} preload="metadata" muted playsInline onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} />
      <span className="vplay"><Play size={30} /></span>
      <span className="vdur"><Icon name="video" size={14} />{dur ? t(dur) : ""}</span>
    </div>
  );
}

function PollView({ m, text }: { m: Msg; text: string }) {
  const [q, ...opts] = text.split("\n");
  const names = opts.map((o) => o.replace(/^○\s*/, ""));
  const [st, setSt] = useState<PollState | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => { api.pollState(m.chat, m.id).then(setSt).catch(() => {}); }, [m.chat, m.id]);
  useEffect(() => {
    load();
    const un = on<{ chat: string; id: string }>("wa://message-updated", (p) => { if (p.chat === m.chat && p.id === m.id) load(); });
    return () => { un.then((f) => f()); };
  }, [load, m.chat, m.id]);
  const options = st?.known ? st.options : names.map((n) => ({ name: n, count: 0, voters: [], mine: false }));
  const total = Math.max(1, st?.voters ?? 0);
  const max = Math.max(1, ...options.map((o) => o.count));
  const toggle = (o: PollOpt) => {
    if (!st?.known) { setErr(tx("Bu anketin anahtarı bu cihazda yok, oy verilemez")); return; }
    const cur = options.filter((x) => x.mine).map((x) => x.name);
    const next = st.multi ? (o.mine ? cur.filter((n) => n !== o.name) : [...cur, o.name]) : (o.mine ? [] : [o.name]);
    setSt({ ...st, options: st.options.map((x) => ({ ...x, mine: next.includes(x.name) })) });
    api.pollVote(m.chat, m.id, next).then(load).catch((e) => { setErr(String(e)); load(); });
  };
  const voterCount = options.reduce((a, o) => a + o.count, 0);
  return (
    <div className="poll">
      <div className="poll-q">{q}</div>
      <small>{st?.multi ? tx("Birden fazla seçin") : tx("Birini seçin")}</small>
      {options.map((o) => (
        <div key={o.name} className={"poll-o" + (o.mine ? " mine" : "")} onClick={() => toggle(o)} title={o.voters.join(", ")}>
          <i className={st?.multi ? "sq" : ""}>{o.mine && <Icon name="check" size={13} />}</i>
          <div className="pb"><div className="pt"><span>{o.name}</span><b>{o.count}</b></div><div className="bar"><div style={{ width: `${(o.count / max) * (voterCount ? 100 : 0)}%` }} /></div>{o.voters.length > 0 && <div className="pvoters">{o.voters.join(", ")}</div>}</div>
        </div>
      ))}
      {err && <div className="poll-err">{err}</div>}
      <div className="poll-n">{total && voterCount ? `${voterCount} oy` : tx("Henüz oy yok")}</div>
    </div>
  );
}

type Props = {
  m: Msg; quoteName: string; fmt: (s: string, rich?: boolean) => string; showSender: boolean; senderName: string; senderSub: string; highlight: boolean; selfJid: string; selfName: string;
  groupedWithPrev: boolean; selecting?: boolean; picked?: boolean; onPick?: () => void; onMenu: (m: Msg, x: number, y: number) => void; tr?: string;
};

const thumbCache = new Map<string, string>();
function ThumbImg({ path, onClick }: { path: string; onClick: () => void }) {
  const [src, setSrc] = useState(() => thumbCache.get(path) || "");
  useEffect(() => {
    if (thumbCache.has(path)) { setSrc(thumbCache.get(path)!); return; }
    let on = true;
    api.thumb(path).then((t) => { thumbCache.set(path, fileUrl(t)); on && setSrc(fileUrl(t)); }).catch(() => { thumbCache.set(path, fileUrl(path)); on && setSrc(fileUrl(path)); });
    return () => { on = false; };
  }, [path]);
  return <img className="media" src={src || undefined} style={src ? undefined : { minWidth: 220, minHeight: 160, background: "var(--panel2)" }} loading="lazy" decoding="async" onClick={onClick} onError={(e) => { if (src !== fileUrl(path)) e.currentTarget.src = fileUrl(path); }} />;
}

export const Bubble = memo(function Bubble({ selecting, picked, onPick, m, quoteName, fmt, showSender, senderName, senderSub, highlight, selfJid, selfName, groupedWithPrev, onMenu, tr }: Props) {
  const reactions = parseReactions(m.reactions);
  const grouped = Object.entries(reactions.reduce<Record<string, number>>((a, r) => ((a[r.emoji] = (a[r.emoji] || 0) + 1), a), {}));
  const [copied, setCopied] = useState<"" | "t" | "i">("");
  const flashCopied = (k: "t" | "i") => { setCopied(k); setTimeout(() => setCopied(""), 1200); };
  const tick = m.from_me ? <span className={"ticks" + (m.status >= 3 ? " read" : "")}>{m.status < 0 ? "!" : <Ticks double={m.status >= 2} read={m.status >= 3} />}</span> : null;
  const isSticker = m.kind === "sticker";
  const color = nameColor(senderName || m.sender);
  const openProfile = () => window.dispatchEvent(new CustomEvent("open-profile", { detail: { jid: m.sender } }));

  return (
    <div id={"m-" + m.id} className={"msgrow " + (m.from_me ? "out" : "in") + (selecting ? " selmode" : "") + (picked ? " picked" : "") + (highlight ? " hl" : "") + (groupedWithPrev ? " cont" : "")}
      onClickCapture={(e) => { if (selecting && !m.deleted) { e.preventDefault(); e.stopPropagation(); onPick?.(); } }}
      onDoubleClick={(e) => {
        if (selecting) return;
        if ((e.target as HTMLElement).closest("a,button,input,video,.poll,.mention,.vp,.lightbox")) return;
        if (m.deleted) return;
        window.getSelection()?.removeAllRanges();
        window.dispatchEvent(new CustomEvent("reply-msg", { detail: { id: m.id } }));
      }}
      onContextMenu={(e) => { e.preventDefault(); onMenu(m, e.clientX, e.clientY); }}>
      {selecting && <span className={"selbox" + (picked ? " on" : "")}>{picked && <Icon name="check" size={14} />}</span>}
      {showSender && !m.from_me && (
        <div className="avcol">{!groupedWithPrev && <button title={senderName} onClick={openProfile}><Avatar name={senderName} id={m.sender} size={32} /></button>}</div>
      )}
      <div className={"bubble" + (m.deleted ? " revoked" : "") + (isSticker ? " nobg" : "") + (m.kind === "image" && !m.text ? " imgonly" : "") + (grouped.length ? " hasreact" : "")}>
        <button className="more" title={tx("Menü")} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu(m, r.left, r.bottom + 4); }}><Icon name="down" size={18} /></button>
        {showSender && !m.from_me && !groupedWithPrev && (
          <div className="sender"><span className="sname" style={{ color }} onClick={openProfile}>{senderName}</span>{senderSub && <span className="push">{senderSub}</span>}</div>
        )}
        {m.quoted_text && <div className={"quote" + (m.quoted_id ? " jump" : "")} onClick={() => m.quoted_id && window.dispatchEvent(new CustomEvent("goto-msg", { detail: { id: m.quoted_id } }))}>{quoteName && <b style={{ color: nameColor(quoteName) }}>{quoteName}</b>}<span>{fmt(m.quoted_text)}</span></div>}
        {m.deleted && !m.text && !m.has_media && !m.media_path ? (
          <em className="deleted"><Icon name="ban" size={15} /> {m.from_me ? tx("Bu mesajı sildin") : tx("Bu mesaj silindi")}</em>
        ) : (
          <>
            <Media m={m} avatarJid={m.from_me ? selfJid : m.sender} avatarName={m.from_me ? selfName : senderName} />
            {m.kind === "location" && !m.text && <div className="text"><Icon name="mapPin" size={16} /> Konum</div>}
            {m.kind === "contact" && <ContactCards text={m.text} />}
            {m.kind === "poll" && <PollView m={m} text={fmt(m.text)} />}
            {m.text && m.kind !== "contact" && m.kind !== "poll" && <div className="text"><Linkified text={fmt(m.text, true)} /></div>}
            {!tr && !m.from_me && (m.kind === "ptt" || m.kind === "audio") && <button className="sttbtn" onClick={() => window.dispatchEvent(new CustomEvent("stt-req", { detail: { chat: m.chat, id: m.id } }))}><Icon name="mic" size={12} /> {tx("Yazıya çevir")}</button>}
            {tr && <div className="trline"><Icon name="globe" size={12} /> <span>{tr}</span></div>}
            {m.kind === "text" && firstUrl(m.text) && <LinkCard url={firstUrl(m.text)} />}
            {!m.text && !m.has_media && !m.media_path && !["location", "contact", "poll"].includes(m.kind) && <span className="unsup"><Icon name="info" size={15} /> {m.kind === "text" ? tx("Boş mesaj") : tx("Bu mesaj görüntülenemiyor")}</span>}
          </>
        )}
        {m.deleted && (m.text || m.has_media || m.media_path) && <div className="delmark"><Icon name="ban" size={13} /> {m.from_me ? tx("Bu mesajı herkesten sildin") : tx("Bu mesaj silindi")}</div>}
        <div className="foot">{m.starred && <Icon name="star" size={11} fill className="fstar" />}{m.edited && <em className="fedit">{tx("düzenlendi")}</em>}<span>{fmtClock(m.ts)}</span>{tick}</div>
        {grouped.length > 0 && <div className="reacts">{grouped.map(([e, n]) => <span key={e}>{e}{n > 1 ? <i>{n}</i> : null}</span>)}</div>}
      </div>
      {!selecting && !m.deleted && (m.text || (m.kind === "image" && m.media_path)) && (
        <div className="hact">
          {m.kind === "image" && m.media_path && <button title={tx("Resmi kopyala")} onClick={() => { copyImage(fileUrl(m.media_path)).then(() => flashCopied("i")).catch(() => {}); }}><Icon name={copied === "i" ? "check" : "image"} size={15} /></button>}
          {m.text && m.kind !== "poll" && <button title={m.kind === "image" ? tx("Yazıyı kopyala") : tx("Kopyala")} onClick={() => { navigator.clipboard.writeText(m.text).then(() => flashCopied("t")).catch(() => {}); }}><Icon name={copied === "t" ? "check" : "copy"} size={15} /></button>}
          <button title={tx("Yanıtla")} onClick={() => window.dispatchEvent(new CustomEvent("reply-msg", { detail: { id: m.id } }))}><Icon name="reply" size={15} /></button>
        </div>
      )}
    </div>
  );
});
