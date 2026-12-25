import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { tx } from "../i18n";
import { Icon } from "./Icon";

type Item = { category: string; value: string };
const V: Record<string, string> = { all: "Herkes", contacts: "Kişilerim", contact_blacklist: "Kişilerim (bazı istisnalarla)", none: "Hiç kimse", match_last_seen: "Son görülmeyle aynı", known: "Tanıdık numaralar" };
const OPTS: Record<string, string[]> = {
  last: ["all", "contacts", "none"], online: ["all", "match_last_seen"], profile: ["all", "contacts", "none"],
  status: ["all", "contacts", "none"], groupadd: ["all", "contacts"], readreceipts: ["all", "none"], calladd: ["all", "known"],
};
const L: Record<string, string> = { last: "Son görülme", online: "Çevrimiçi durumu", profile: "Profil fotoğrafı", status: "Hakkımda", groupadd: "Beni gruplara ekleyebilenler", readreceipts: "Okundu bilgisi (mavi tik)", calladd: "Beni arayabilenler" };

export function PrivacySettings() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [blocked, setBlocked] = useState<{ jid: string; name: string }[]>([]);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState("");
  const load = useCallback(() => {
    setErr("");
    api.privacyGet().then(setItems).catch((e) => { setItems([]); setErr(String(e)); });
    api.blocklist().then(setBlocked).catch(() => {});
  }, []);
  useEffect(load, [load]);
  const set = async (c: string, v: string) => {
    setBusy(c); setErr("");
    try { await api.privacySet(c, v); setItems((l) => (l || []).map((x) => x.category === c ? { ...x, value: v } : x)); } catch (e) { setErr(String(e)); }
    setBusy("");
  };
  return (
    <div className="snd">
      <h3>{tx("Gizlilik")}</h3>
      {items === null && <p className="muted">{tx("Yükleniyor…")}</p>}
      {items !== null && items.length === 0 && <p className="muted">{tx("Gizlilik ayarları alınamadı (bağlı olmayabilirsin).")}</p>}
      {(items || []).map((it) => {
        const opts = OPTS[it.category] || [];
        const list = opts.includes(it.value) ? opts : [it.value, ...opts];
        return (
          <div key={it.category} className="snd-row"><span>{tx(L[it.category] || it.category)}</span>
            <select value={it.value} disabled={busy === it.category} onChange={(e) => set(it.category, e.target.value)}>
              {list.map((o) => <option key={o} value={o} disabled={!opts.includes(o)}>{tx(V[o] || o)}</option>)}
            </select></div>
        );
      })}
      {err && <p className="ip-err">{err}</p>}
      <div className="snd-row"><span>{tx("Engellenen kişiler")} ({blocked.length})</span></div>
      <div className="snd-list">
        {blocked.length === 0 && <p className="muted small">{tx("Engellenmiş kimse yok.")}</p>}
        {blocked.map((b) => (
          <div key={b.jid} className="snd-item"><Icon name="ban" size={15} /><span>{b.name}</span>
            <button className="snd-add" style={{ padding: "3px 10px" }} onClick={() => api.block(b.jid, false).then(load).catch((e) => setErr(String(e)))}>{tx("Engeli kaldır")}</button></div>
        ))}
      </div>
      <p className="muted small">{tx("Bağlı cihazlar listesi bu sürümde desteklenmiyor; telefondan WhatsApp → Bağlı cihazlar bölümünü kullan.")}</p>
    </div>
  );
}
