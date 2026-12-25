import { useEffect, useMemo, useRef, useState } from "react";
import { api, chatTitle, fmtTime, formatPhone, type Chat, type Label, type Msg } from "../api";
import { Avatar } from "./Avatar";
import { Hl, snippet } from "../search";
import { Icon, Ticks, type IconName } from "./Icon";
import { Menu } from "./ContextMenu";
import { tx } from "../i18n";

type Props = {
  onNewGroup: () => void;
  typingText: (jid: string) => string;
  chats: Chat[]; labels: Label[]; active: string; archivedMode: boolean; archivedCount: number; connected: boolean;
  titleOf: (jid: string) => string; fmt: (s: string, rich?: boolean) => string;
  onSelect: (jid: string, msgId?: string, q?: string) => void; onQuery: (q: string) => void; senderLabel: (m: Msg) => string; onToggleArchived: () => void;
  onChatMenu: (c: Chat, x: number, y: number) => void;
};
type Filter = "all" | "unread" | "fav" | "groups" | string;

const PREVIEW: [string, IconName][] = [
  [tx("Fotoğraf"), "image"], [tx("Video"), "video"], [tx("Ses mesajı"), "mic"], [tx("Belge"), "file"], [tx("Çıkartma"), "sticker"],
  ["Konum", "mapPin"], [tx("Kişi"), "user"], [tx("Bu mesaj silindi"), "ban"],
];
function Preview({ text }: { text: string }) {
  const hit = PREVIEW.find(([p]) => text.startsWith(p));
  if (!hit) return <>{text}</>;
  return <><Icon name={hit[1]} size={15} className="pv-ico" />{text}</>;
}

export function Sidebar({ onNewGroup, typingText, chats, labels, active, archivedMode, archivedCount, connected, titleOf, fmt, onSelect, onQuery, senderLabel, onToggleArchived, onChatMenu }: Props) {
  const [plusMenu, setPlusMenu] = useState<{ x: number; y: number } | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [hits, setHits] = useState<Msg[]>([]);
  const [shown, setShown] = useState(40);
  const [hf, setHf] = useState<{ who: "" | "me" | "them"; kind: "" | "image" | "document" | "link"; days: 0 | 7 | 30 }>({ who: "", kind: "", days: 0 });
  const hitsF = useMemo(() => hits.filter((m) =>
    (hf.who === "" || (hf.who === "me" ? m.from_me : !m.from_me)) &&
    (hf.kind === "" || (hf.kind === "link" ? /https?:\/\//.test(m.text) : hf.kind === "image" ? (m.kind === "image" || m.kind === "video") : m.kind === "document")) &&
    (hf.days === 0 || m.ts > Date.now() / 1000 - hf.days * 86400)), [hits, hf]);
  const hfOn = hf.who !== "" || hf.kind !== "" || hf.days !== 0;
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    onQuery(q.trim().length >= 2 ? q.trim() : "");
    if (q.trim().length < 2) return setHits([]);
    let live = true;
    const t = setTimeout(() => api.search(q.trim()).then((h) => { if (live) { setHits(h); setShown(40); } }), 300);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const ql = q.trim().toLowerCase();
  const digits = q.replace(/[\s()+-]/g, "");
  // 10 haneli (5xx...) veya 0'lı 11 haneli numaralar Türkiye (+90) kabul edilir.
  const full = /^0\d{10}$/.test(digits) ? "90" + digits.slice(1) : /^[1-9]\d{9}$/.test(digits) ? "90" + digits : digits;
  const isNumber = /^\d{7,15}$/.test(digits);
  const unreadTotal = useMemo(() => chats.filter((c) => c.unread > 0).length, [chats]);

  const list = chats.filter((c) => {
    if (filter === "unread" && !c.unread) return false;
    if (filter === "fav" && !c.favorite) return false;
    if (filter === "groups" && !c.is_group) return false;
    if (filter === "waiting" && (c.is_group || c.last_me || !c.last_ts || c.jid.endsWith("@newsletter") || c.jid.startsWith("status@") || c.last_preview === "")) return false;
    if (!["all", "unread", "fav", "groups", "waiting"].includes(filter) && !c.labels.split(",").includes(filter)) return false;
    return !ql || titleOf(c.jid).toLowerCase().includes(ql) || c.jid.includes(ql) || c.phone.includes(digits || "\u0000");
  });

  const chip = (id: Filter, label: string, count?: number) => (
    <button key={id} className={"chip" + (filter === id ? " on" : "")} onClick={() => setFilter(id)}>{label}{count ? <i>{count}</i> : null}</button>
  );

  return (
    <aside className="sidebar">
      {plusMenu && <Menu x={plusMenu.x} y={plusMenu.y} onClose={() => setPlusMenu(null)} items={[
        { label: tx("Yeni sohbet (numara yaz)"), icon: "newchat", onClick: () => search.current?.focus() },
        { label: tx("Yeni grup"), icon: "users", onClick: onNewGroup },
      ]} />}
      <header data-tauri-drag-region>
        {archivedMode && <button className="icon" onClick={onToggleArchived} title={tx("Sohbetlere dön")}><Icon name="back" size={22} /></button>}
        <h2 data-tauri-drag-region>{archivedMode ? tx("Arşivlenmiş") : tx("Sohbetler")}</h2>
        <div className="hbtns">
          <span className={"conn " + (connected ? "on" : "off")} title={connected ? tx("Bağlı") : tx("Bağlantı yok")} />
          <button className="icon pillbtn" title={tx("Yeni sohbet / yeni grup")} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPlusMenu({ x: r.left - 120, y: r.bottom + 6 }); }}><Icon name="plus" size={22} /></button>
        </div>
      </header>
      <div className="search">
        <Icon name="search" size={17} />
        <input ref={search} placeholder={tx("Ara veya yeni sohbet")} value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") { setQ(""); e.currentTarget.blur(); } }} />
        {q && <button className="clear" onClick={() => setQ("")}><Icon name="x" size={16} /></button>}
      </div>
      <div className="chips">
        {chip("all", tx("Tümü"))}
        {chip("unread", tx("Okunmamış"), unreadTotal)}
        {chip("fav", tx("Favoriler"))}
        {chip("groups", tx("Gruplar"))}
        {chip("waiting", tx("Yanıt bekleyen"))}
        {labels.map((l) => chip(l.id, l.name))}
      </div>
      <div className="chatlist">
        {isNumber && (
          <div className="chat" onClick={() => { onSelect(full + "@s.whatsapp.net"); setQ(""); }}>
            <Avatar name="+" id={"+" + digits} /><div className="meta"><div className="title">{formatPhone(full)}</div><div className="preview">{tx("Bu numaraya mesaj gönder")}</div></div>
          </div>
        )}
        {!archivedMode && archivedCount > 0 && !ql && filter === "all" && (
          <div className="chat archrow" onClick={onToggleArchived}>
            <div className="arch-ico"><Icon name="archive" size={22} /></div>
            <div className="meta"><div className="top"><span className="title">{tx("Arşivlenmiş")}</span><span className="time">{archivedCount}</span></div></div>
          </div>
        )}
        {list.map((c) => {
          const title = titleOf(c.jid);
          const muted = c.muted_until !== 0 && (c.muted_until < 0 || c.muted_until * (c.muted_until < 1e12 ? 1000 : 1) > Date.now());
          return (
            <div key={c.jid} data-jid={c.jid} className={"chat" + (c.jid === active ? " active" : "")} title={c.urgency >= 15 ? `Aciliyet ${c.urgency}/100 · ${c.urgency_reason}` : undefined}
              style={c.urgency >= 15 ? { boxShadow: `inset 4px 0 0 color-mix(in srgb, #ef2b3a ${Math.max(30, c.urgency)}%, transparent)`, background: `color-mix(in srgb, #9b0a14 ${Math.round(c.urgency * 0.35)}%, transparent)` } : undefined} onClick={() => onSelect(c.jid)}
              onContextMenu={(e) => { e.preventDefault(); onChatMenu(c, e.clientX, e.clientY); }}>
              <Avatar name={title} id={c.jid} />
              <div className="meta">
                <div className="top"><span className="title">{title}</span><span className={"time" + (c.unread && !muted ? " unread" : "")}>{fmtTime(c.last_ts)}</span></div>
                <div className="bottom">
                  <span className={"preview" + (typingText(c.jid) ? " typingnow" : "")}>{typingText(c.jid) ? typingText(c.jid) : <>{c.last_me && c.last_preview && <span className={"lastticks" + (c.last_status >= 3 ? " read" : "")}>{c.last_status < 0 ? "!" : <Ticks double={c.last_status >= 2} read={c.last_status >= 3} />}</span>}{!c.last_me && c.last_from && c.last_preview && <span className="lastfrom">{/^\d{8,}$/.test(c.last_from) ? formatPhone(c.last_from) : c.last_from}: </span>}<Preview text={fmt(c.last_preview)} /></>}</span>
                  {muted && <Icon name="bellOff" size={15} className="st-ico" />}
                  {c.pinned && <Icon name="pin" size={15} className="st-ico" />}
                  {c.unread > 0 && <span className={"badge" + (muted ? " muted" : "")}>{c.unread}</span>}
                  <button className="rowmore" onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); onChatMenu(c, r.left, r.bottom + 4); }}><Icon name="down" size={18} /></button>
                </div>
              </div>
            </div>
          );
        })}
        {hits.length > 0 && <div className="section">{tx("Mesajlarda bulunanlar ·")} {hitsF.length}{hits.length >= 300 && !hfOn ? "+" : ""}</div>}
        {hits.length > 0 && (
          <div className="hitfilters">
            {([["who", "me", tx("Benim")], ["who", "them", tx("Gelen")], ["kind", "image", tx("Medya")], ["kind", "document", tx("Belge")], ["kind", "link", tx("Bağlantı")], ["days", 7, tx("7 gün")], ["days", 30, tx("30 gün")]] as [string, string | number, string][]).map(([k, v, l]) => (
              <button key={k + v} className={"chip sm" + ((hf as Record<string, unknown>)[k] === v ? " on" : "")} onClick={() => { setHf((f) => ({ ...f, [k]: (f as Record<string, unknown>)[k] === v ? (k === "days" ? 0 : "") : v })); setShown(40); }}>{l}</button>
            ))}
            {hfOn && <button className="chip sm" onClick={() => setHf({ who: "", kind: "", days: 0 })}>✕</button>}
          </div>
        )}
        {hits.length > 0 && hitsF.length === 0 && <p className="empty">{tx("Bu filtrelerle sonuç yok")}</p>}
        {hitsF.slice(0, shown).map((m) => (
          <div key={m.chat + m.id} className="chat hit" onClick={() => onSelect(m.chat, m.id, q.trim())}>
            <Avatar name={titleOf(m.chat)} id={m.chat} />
            <div className="meta">
              <div className="top"><span className="title">{titleOf(m.chat)}</span><span className="time">{fmtTime(m.ts)}</span></div>
              <div className="bottom"><span className="preview hitprev">{(m.from_me || m.chat.endsWith("@g.us")) && <b className="hitwho">{m.from_me ? "Sen" : senderLabel(m)}: </b>}<Hl text={snippet(fmt(m.text), q.trim())} q={q.trim()} /></span></div>
            </div>
          </div>
        ))}
        {hitsF.length > shown && <button className="more-hits" onClick={() => setShown((n) => n + 60)}>{tx("Daha fazla göster (")}{hitsF.length - shown})</button>}
        {list.length === 0 && hits.length === 0 && !isNumber && (
          <p className="empty">{ql ? tx("Sonuç bulunamadı") : filter === "fav" ? tx("Henüz favori sohbet yok. Bir sohbete sağ tıklayıp favorilere ekleyebilirsin.") : filter === "all" ? tx("Sohbet yok. İlk bağlantıda geçmiş telefondan senkronlanır, birkaç dakika sürebilir.") : tx("Bu filtreyle eşleşen sohbet yok.")}</p>
        )}
      </div>
    </aside>
  );
}
export { chatTitle };
