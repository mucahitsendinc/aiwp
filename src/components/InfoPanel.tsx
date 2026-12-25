import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, fileUrl, fmtDay, formatPhone, type Chat, type CommonGroup, type GroupInfo, type Member, type Msg } from "../api";
import { Avatar } from "./Avatar";
import { PersonaBox } from "./PersonaBox";
import { Icon, type IconName } from "./Icon";
import { Menu } from "./ContextMenu";
import { tx } from "../i18n";

type Action = { label: string; icon: IconName; fill?: boolean; danger?: boolean; onClick: () => void };
type Props = {
  chat: Chat; title: string; phone: string; group: GroupInfo | null; me: string;
  actions: Action[]; onClose: () => void; onOpenChat: (jid: string) => void; onChanged: () => void;
  titleOf: (jid: string) => string; onMute: (ms: number) => void; onFavorite: () => void;
};

const nameOfMember = (m: Member) => (m.name && m.saved ? m.name : m.phone ? formatPhone(m.phone) : m.name || "Bilinmeyen numara");

import { loadSnd, setChatSound, playSound, soundName } from "../sounds";
import { SoundOptions } from "./SoundSettings";
export function InfoPanel({ chat, title, phone, group, me, actions, onClose, onOpenChat, onChanged, titleOf, onMute, onFavorite }: Props) {
  const [snd, setSnd] = useState(loadSnd());
  const [common, setCommon] = useState<CommonGroup[]>([]);
  const [media, setMedia] = useState<Msg[]>([]);
  const [tab, setTab] = useState<"" | "media" | "docs" | "links">("");
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(title);
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState<{ m: Member; x: number; y: number } | null>(null);
  const [err, setErr] = useState("");
  const [invite, setInvite] = useState("");
  const myUser = me.split(":")[0].split("@")[0];

  useEffect(() => { setSubject(title); setTab(""); setEditing(false); setInvite(""); }, [chat.jid, title]);
  useEffect(() => { if (!chat.is_group) api.commonGroups(chat.jid).then(setCommon).catch(() => {}); }, [chat.jid]);
  useEffect(() => { api.messages(chat.jid, undefined, 20000).then(setMedia); }, [chat.jid]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const medias = useMemo(() => media.filter((m) => (m.kind === "image" || m.kind === "video") && !m.deleted), [media]);
  const docs = useMemo(() => media.filter((m) => m.kind === "document" && !m.deleted), [media]);
  const links = useMemo(() => media.flatMap((m) => (m.text.match(/https?:\/\/[^\s<>]+/g) || []).map((u) => ({ u, ts: m.ts }))), [media]);
  const fail = (e: unknown) => { setErr(String(e)); setTimeout(() => setErr(""), 4000); };
  const muted = chat.muted_until !== 0;

  const saveSubject = async () => {
    if (subject.trim() && subject.trim() !== title) await api.groupSetSubject(chat.jid, subject.trim()).then(onChanged).catch(fail);
    setEditing(false);
  };
  const changePic = async () => {
    const p = await open({ multiple: false, filters: [{ name: tx("Görsel"), extensions: ["png", "jpg", "jpeg", "webp"] }] });
    if (typeof p === "string") api.groupSetPicture(chat.jid, p).catch(fail);
  };
  const members = (group?.members || []).filter((m) => !q || nameOfMember(m).toLowerCase().includes(q.toLowerCase()) || m.phone.includes(q));
  members.sort((a, b) => Number(b.admin) - Number(a.admin) || nameOfMember(a).localeCompare(nameOfMember(b), "tr"));

  const row = (icon: IconName, label: string, right?: string, onClick?: () => void) => (
    <button className="ip-row" onClick={onClick} disabled={!onClick}><Icon name={icon} size={20} /><span>{label}</span>{right && <em>{right}</em>}{onClick && <Icon name="down" size={16} style={{ transform: "rotate(-90deg)" }} />}</button>
  );

  return (
    <aside className="infopanel" role="dialog">
      <header>
        <button className="icon" onClick={onClose}><Icon name="x" size={20} /></button>
        <b>{chat.is_group ? tx("Grup bilgisi") : tx("Kişi bilgisi")}</b>
      </header>
      <div className="ip-scroll">
        <div className="ip-hero">
          <div className="ip-av"><Avatar name={title} id={chat.jid} size={170} />
            {chat.is_group && group?.am_admin && <button className="ip-camera" onClick={changePic} title={tx("Fotoğrafı değiştir")}><Icon name="image" size={20} /></button>}
          </div>
          {editing ? (
            <input className="ip-edit" autoFocus value={subject} onChange={(e) => setSubject(e.target.value)} onBlur={saveSubject}
              onKeyDown={(e) => { if (e.key === "Enter") saveSubject(); if (e.key === "Escape") { e.stopPropagation(); setEditing(false); } }} />
          ) : (
            <h2>{title}{chat.is_group && group?.am_admin && <button className="icon" onClick={() => setEditing(true)} title={tx("Adı düzenle")}><Icon name="newchat" size={17} /></button>}</h2>
          )}
          {!chat.is_group && phone && <div className="ip-sub">{phone}</div>}
          {chat.is_group && <div className="ip-sub">{tx("Grup ·")} {group?.members.length ?? chat.phone ?? ""} {tx("üye")}</div>}
          {chat.is_group && group?.creation_time ? <div className="ip-sub small">{tx("Oluşturulma:")} {fmtDay(group.creation_time)}</div> : null}
        </div>
        {err && <div className="ip-err">{err}</div>}

        {chat.is_group && group?.description && <div className="ip-card ip-desc">{group.description}</div>}

        {chat.is_group && group && (
          <div className="ip-card gset">
            <div className="ip-h">{tx("Grup ayarları")}</div>
            <div className="ip-row static"><Icon name="clock" size={20} /><span>{tx("Kaybolan mesajlar")}</span>
              <select disabled={!group.am_admin} value={String(group.ephemeral || 0)} onChange={(e) => api.groupSetOption(chat.jid, "ephemeral", Number(e.target.value)).then(onChanged).catch(fail)}>
                {![0, 86400, 604800, 7776000].includes(group.ephemeral) && <option value={group.ephemeral}>{tx("Özel")}</option>}
                <option value="0">{tx("Kapalı")}</option><option value="86400">24 saat</option><option value="604800">{tx("7 gün")}</option><option value="7776000">{tx("90 gün")}</option>
              </select>
            </div>
            <label className="ip-row static"><Icon name="lock" size={20} /><span>{tx("Yalnızca yöneticiler grup bilgisini düzenleyebilir")}</span>
              <input type="checkbox" disabled={!group.am_admin} checked={group.locked} onChange={(e) => api.groupSetOption(chat.jid, "locked", e.target.checked ? 1 : 0).then(onChanged).catch(fail)} /></label>
            <label className="ip-row static"><Icon name="send" size={20} /><span>{tx("Yalnızca yöneticiler mesaj gönderebilir")}</span>
              <input type="checkbox" disabled={!group.am_admin} checked={group.announce} onChange={(e) => api.groupSetOption(chat.jid, "announce", e.target.checked ? 1 : 0).then(onChanged).catch(fail)} /></label>
            {!group.am_admin && <p className="muted ip-none">{tx("Bu ayarları yalnızca yöneticiler değiştirebilir.")}</p>}
            <button className="ip-row" onClick={() => api.groupInviteLink(chat.jid, false).then(setInvite).catch(fail)}><Icon name="link" size={20} /><span>{tx("Davet bağlantısı")}</span><em>{invite ? "" : tx("Göster")}</em></button>
            {invite && <div className="link"><span style={{ flex: 1 }}>{invite}</span>
              <button className="icon" title={tx("Kopyala")} onClick={() => { navigator.clipboard.writeText(invite); window.dispatchEvent(new CustomEvent("toast", { detail: tx("Bağlantı kopyalandı") })); }}><Icon name="copy" size={17} /></button>
              {group.am_admin && <button className="icon" title={tx("Bağlantıyı sıfırla")} onClick={() => { if (confirm(tx("Eski davet bağlantısı geçersiz olacak. Sıfırlansın mı?"))) api.groupInviteLink(chat.jid, true).then(setInvite).catch(fail); }}><Icon name="refresh" size={17} /></button>}</div>}
          </div>
        )}

        <div className="ip-card">
          {row("image", tx("Medya, bağlantı ve belgeler"), String(medias.length + docs.length + links.length), () => setTab(tab ? "" : "media"))}
          {tab && (
            <div className="ip-media">
              <div className="ip-tabs">
                <button className={tab === "media" ? "on" : ""} onClick={() => setTab("media")}>Medya {medias.length}</button>
                <button className={tab === "docs" ? "on" : ""} onClick={() => setTab("docs")}>Belgeler {docs.length}</button>
                <button className={tab === "links" ? "on" : ""} onClick={() => setTab("links")}>{tx("Bağlantılar")} {links.length}</button>
              </div>
              {tab === "media" && <div className="ip-grid">{medias.slice(-120).reverse().map((m) => <Thumb key={m.id} m={m} />)}</div>}
              {tab === "docs" && docs.slice().reverse().map((m) => <div key={m.id} className="ip-line"><Icon name="file" size={18} />{m.text || tx("Belge")}<small>{fmtDay(m.ts)}</small></div>)}
              {tab === "links" && links.slice().reverse().map((l, i) => <div key={i} className="ip-line link" onClick={() => openUrl(l.u).catch(() => {})}><Icon name="globe" size={18} />{l.u}</div>)}
              {((tab === "media" && !medias.length) || (tab === "docs" && !docs.length) || (tab === "links" && !links.length)) && <p className="muted ip-none">{tx("Yok")}</p>}
            </div>
          )}
        </div>

        <div className="ip-card">
          <div className="ip-row static"><Icon name="bellOff" size={20} /><span>{tx("Sessize al")}</span>
            <select value={muted ? "x" : "0"} onChange={(e) => { const v = e.target.value; if (v !== "x") onMute(v === "0" ? 0 : v === "8" ? Date.now() + 8 * 3600_000 : v === "w" ? Date.now() + 7 * 86400_000 : -1); }}>
              {muted && <option value="x">{tx("Sessiz")}</option>}
              <option value="0">{tx("Hayır")}</option><option value="8">8 saat</option><option value="w">1 hafta</option><option value="a">{tx("Her zaman")}</option>
            </select>
          </div>
          <div className="ip-row static"><Icon name="mic" size={20} /><span>{tx("Bildirim sesi")}</span>
            <select value={snd.chats[chat.jid] || "default"} onChange={(e) => { setChatSound(chat.jid, e.target.value); setSnd(loadSnd()); if (e.target.value !== "off" && e.target.value !== "default") playSound(e.target.value); }}>
              <option value="default">{tx("Varsayılan")} ({soundName(snd, snd.def)})</option><option value="off">{tx("Kapalı")}</option><SoundOptions cfg={snd} />
            </select></div>
          <button className="ip-row" onClick={onFavorite}><Icon name="star" size={20} fill={!!chat.favorite} style={chat.favorite ? { color: "#f5b942" } : undefined} /><span>{chat.favorite ? tx("Favorilerden çıkar") : tx("Favorilere ekle")}</span><em>{chat.favorite ? tx("Evet") : ""}</em></button>
        </div>

        {chat.is_group && group && (
          <div className="ip-card">
            <div className="ip-h">{group.members.length} {tx("üye")}</div>
            {group.members.length > 12 && <div className="search ip-search"><Icon name="search" size={16} /><input placeholder={tx("Üye ara")} value={q} onChange={(e) => setQ(e.target.value)} /></div>}
            {members.map((m) => {
              const isMe = m.user === myUser || m.phone === myUser;
              return (
                <div key={m.user} className="ip-member" onClick={() => m.phone && onOpenChat(m.phone + "@s.whatsapp.net")}
                  onContextMenu={(e) => { e.preventDefault(); if (group.am_admin && !isMe) setMenu({ m, x: e.clientX, y: e.clientY }); }}>
                  <Avatar name={nameOfMember(m)} id={m.phone ? m.phone + "@s.whatsapp.net" : m.jid} size={40} />
                  <div className="ip-mi"><b>{isMe ? "Sen" : nameOfMember(m)}</b>{!isMe && m.phone && m.saved && <small>{formatPhone(m.phone)}</small>}</div>
                  {m.admin && <span className="ip-admin">{tx("Grup yöneticisi")}</span>}
                  {group.am_admin && !isMe && <button className="icon" onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ m, x: r.left - 200, y: r.bottom }); }}><Icon name="more" size={18} /></button>}
                </div>
              );
            })}
          </div>
        )}

        {!chat.is_group && (
          <div className="ip-card">
            <div className="ip-h">{common.length} {tx("ortak grup")}</div>
            {common.slice(0, 40).map((g) => (
              <div key={g.jid} className="ip-member" onClick={() => onOpenChat(g.jid)}>
                <Avatar name={g.name || titleOf(g.jid)} id={g.jid} size={40} /><div className="ip-mi"><b>{g.name || titleOf(g.jid)}</b></div>
              </div>
            ))}
            {!common.length && <p className="muted ip-none">{tx("Ortak grup bulunamadı (gruplar arka planda yükleniyor olabilir).")}</p>}
          </div>
        )}

        {!chat.is_group && !chat.jid.endsWith("@newsletter") && <div className="ip-card"><PersonaBox jid={chat.jid} name={title} /></div>}

        <div className="ip-card ip-actions">
          {actions.map((a) => <button key={a.label} className={"ip-act" + (a.danger ? " danger" : "")} onClick={a.onClick}><Icon name={a.icon} size={19} fill={a.fill} />{a.label}</button>)}
        </div>
      </div>
      {menu && <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
        { label: menu.m.admin ? tx("Yöneticiliği kaldır") : tx("Grup yöneticisi yap"), icon: "star", onClick: () => api.groupParticipant(chat.jid, menu.m.jid, menu.m.admin ? "demote" : "promote").then(onChanged).catch(fail) },
        { label: tx("Gruptan çıkar"), icon: "ban", danger: true, onClick: () => api.groupParticipant(chat.jid, menu.m.jid, "remove").then(onChanged).catch(fail) },
      ]} />}
    </aside>
  );
}

function Thumb({ m }: { m: Msg }) {
  const [p, setP] = useState(m.media_path);
  const [busy, setBusy] = useState(false);
  return (
    <div className="ip-thumb" onClick={async () => {
      if (!p) { setBusy(true); try { setP(await api.download(m.chat, m.id)); } catch { /* yoksay */ } setBusy(false); }
      else if (m.kind === "image") window.dispatchEvent(new CustomEvent("lightbox", { detail: fileUrl(p) }));
    }}>
      {p ? (m.kind === "image" ? <img src={fileUrl(p)} loading="lazy" /> : <video src={fileUrl(p)} />) : <Icon name={busy ? "refresh" : m.kind === "video" ? "video" : "download"} size={22} className={busy ? "spin" : ""} />}
    </div>
  );
}
