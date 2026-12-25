import { useMemo, useState } from "react";
import { api, chatTitle, type Chat } from "../api";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { fold } from "../search";
import { tx } from "../i18n";

export function NewGroupModal({ chats, onClose, onCreated }: { chats: Chat[]; onClose: () => void; onCreated: (jid: string) => void }) {
  const [name, setName] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const people = useMemo(() => chats.filter((c) => !c.is_group && !c.jid.endsWith("@newsletter") && !c.jid.startsWith("status@")), [chats]);
  const list = useMemo(() => { const f = fold(q); return people.filter((c) => !f || fold(chatTitle(c)).includes(f) || (c.phone || "").includes(f)); }, [people, q]);
  const toJid = (c: Chat) => (c.phone ? c.phone + "@s.whatsapp.net" : c.jid);
  const toggle = (c: Chat) => setSel((s) => (s.includes(c.jid) ? s.filter((x) => x !== c.jid) : [...s, c.jid]));
  const create = async () => {
    setBusy(true); setErr("");
    try {
      const parts = people.filter((c) => sel.includes(c.jid)).map(toJid);
      const jid = await api.createGroup(name.trim(), parts);
      onCreated(jid);
    } catch (e) { setErr(String(e)); setBusy(false); }
  };
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card small ng" onClick={(e) => e.stopPropagation()}>
        <header><h2>{tx("Yeni grup")}</h2><button className="icon" onClick={onClose}><Icon name="x" size={20} /></button></header>
        <input className="ng-name" autoFocus placeholder={tx("Grup adı")} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        {sel.length > 0 && <div className="ng-sel">{people.filter((c) => sel.includes(c.jid)).map((c) => <span key={c.jid} onClick={() => toggle(c)}>{chatTitle(c)} ✕</span>)}</div>}
        <div className="search"><Icon name="search" size={16} /><input placeholder={tx("Kişi ara")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="ng-list">
          {list.map((c) => (
            <div key={c.jid} className={"ng-row" + (sel.includes(c.jid) ? " on" : "")} onClick={() => toggle(c)}>
              <Avatar name={chatTitle(c)} id={c.jid} size={38} /><span>{chatTitle(c)}</span><i>{sel.includes(c.jid) ? "✓" : ""}</i>
            </div>
          ))}
          {!list.length && <p className="muted" style={{ padding: 12 }}>{tx("Kişi bulunamadı")}</p>}
        </div>
        {err && <div className="ip-err">{err}</div>}
        <button className="primary" disabled={busy || !name.trim() || !sel.length} onClick={create}>{busy ? tx("Oluşturuluyor…") : tx("Grubu oluştur ({0} kişi)", sel.length)}</button>
      </div>
    </div>
  );
}
