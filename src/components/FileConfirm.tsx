import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "./Icon";
import { tx } from "../i18n";

const kb = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
const ext = (n: string) => (n.includes(".") ? n.split(".").pop()!.slice(0, 4).toUpperCase() : "DOSYA");
const COL: Record<string, string> = { ZIP: "#f59e0b", RAR: "#f59e0b", "7Z": "#f59e0b", PDF: "#ef4444", DOC: "#3b82f6", DOCX: "#3b82f6", XLS: "#22c55e", XLSX: "#22c55e", PPT: "#f97316", PPTX: "#f97316", TXT: "#94a3b8", MP3: "#a855f7", WAV: "#a855f7" };

/** Belge/zip gibi medya olmayan dosyaları göndermeden önce onay ister (WhatsApp gibi). */
export function FileConfirm({ paths, chatName, onSend, onClose }: { paths: string[]; chatName: string; onSend: (paths: string[], caption: string) => void; onClose: () => void }) {
  const [files, setFiles] = useState<{ path: string; name: string; size: number }[]>(paths.map((p) => ({ path: p, name: p.split(/[\\/]/).pop() || p, size: 0 })));
  const [cap, setCap] = useState("");
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { api.fileStats(paths).then(setFiles).catch(() => {}); inp.current?.focus(); }, [paths]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);
  const go = () => files.length && onSend(files.map((f) => f.path), cap.trim());
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card fc" onClick={(e) => e.stopPropagation()}>
        <header><h2>{tx("Dosyayı gönder")}</h2><button className="icon" onClick={onClose}><Icon name="x" size={20} /></button></header>
        <div className="fc-list">
          {files.map((f) => (
            <div key={f.path} className="fc-row">
              <span className="fc-ico" style={{ background: COL[ext(f.name)] || "var(--accent2)" }}>{ext(f.name)}</span>
              <div className="fc-t"><b title={f.name}>{f.name}</b><small>{f.size ? kb(f.size) : ""}</small></div>
              {files.length > 1 && <button className="icon" onClick={() => setFiles((l) => l.filter((x) => x.path !== f.path))}><Icon name="x" size={16} /></button>}
            </div>
          ))}
        </div>
        <input ref={inp} className="fc-cap" placeholder={tx("Başlık ekle (isteğe bağlı)")} value={cap} onChange={(e) => setCap(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }} />
        <div className="fc-foot"><small className="muted">{tx("Kime")}: {chatName}</small><button className="pill" onClick={onClose}>{tx("İptal")}</button><button className="pill primary" onClick={go}><Icon name="send" size={16} /> {tx("Gönder")}</button></div>
      </div>
    </div>
  );
}
