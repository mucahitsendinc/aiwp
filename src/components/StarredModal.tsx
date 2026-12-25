import { useEffect, useState } from "react";
import { api, fmtDay, fmtClock, type Msg } from "../api";
import { Icon } from "./Icon";
import { tx } from "../i18n";

export function StarredModal({ titleOf, onClose, onOpen }: { titleOf: (jid: string) => string; onClose: () => void; onOpen: (chat: string, id: string) => void }) {
  const [list, setList] = useState<Msg[] | null>(null);
  const load = () => api.starredMessages().then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const label = (m: Msg) => m.text || ({ image: tx("Fotoğraf"), video: tx("Video"), ptt: tx("Ses mesajı"), audio: tx("Ses"), sticker: tx("Çıkartma"), document: tx("Belge"), location: "Konum", contact: tx("Kişi"), poll: tx("Anket") } as Record<string, string>)[m.kind] || tx("Mesaj");
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card starred" onClick={(e) => e.stopPropagation()}>
        <header><h2>{tx("Yıldızlı mesajlar")}</h2><button className="icon" onClick={onClose}><Icon name="x" size={20} /></button></header>
        {list === null && <p className="muted">{tx("Yükleniyor…")}</p>}
        {list && !list.length && <p className="muted">{tx("Henüz yıldızlı mesaj yok. Bir mesajın menüsünden \"Yıldızla\" seçebilirsin.")}</p>}
        {list?.map((m) => (
          <div key={m.chat + m.id} className="st-row" onClick={() => { onOpen(m.chat, m.id); onClose(); }}>
            <div className="st-top"><b>{m.from_me ? "Sen" : m.sender_name || titleOf(m.sender)}</b><span>› {titleOf(m.chat)}</span><small>{fmtDay(m.ts)} {fmtClock(m.ts)}</small></div>
            <div className="st-txt">{label(m).slice(0, 220)}</div>
            <button className="icon" title={tx("Yıldızı kaldır")} onClick={(e) => { e.stopPropagation(); api.starMessage(m.chat, m.id, false).then(load); }}><Icon name="star" size={18} fill /></button>
          </div>
        ))}
      </div>
    </div>
  );
}
