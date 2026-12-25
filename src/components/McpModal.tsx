import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx } from "../i18n";

type Mcp = { enabled: boolean; running: boolean; port: number; token: string; url: string; send: boolean; command: string };

export function McpModal({ onClose }: { onClose: () => void }) {
  const [s, setS] = useState<Mcp | null>(null);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => { invoke<Mcp>("mcp_status").then(setS).catch((e) => setErr(String(e))); }, []);
  const set = (enabled: boolean, send: boolean) => invoke<Mcp>("mcp_set", { enabled, send }).then((x) => { setS(x); setErr(""); }).catch((e) => setErr(String(e)));
  const copy = (k: string, t: string) => navigator.clipboard.writeText(t).then(() => { setCopied(k); setTimeout(() => setCopied(""), 1500); });
  const json = s ? JSON.stringify({ mcpServers: { aiwp: { type: "http", url: s.url, headers: { Authorization: "Bearer " + s.token } } } }, null, 2) : "";
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <header><h2>WhatsApp MCP</h2><button className="icon" onClick={onClose}>✕</button></header>
        <p className="muted">{tx("Claude Code gibi MCP destekleyen araçlar, bu bilgisayardaki WhatsApp'ına buradan bağlanıp sohbetleri listeleyebilir, mesaj okuyup arayabilir ve mesaj gönderebilir. Sunucu yalnızca bu bilgisayarda (127.0.0.1) dinler ve jeton ister; ağdaki başka cihazlar erişemez.")}</p>
        {s && (<>
          <label className="mcprow"><input type="checkbox" checked={s.enabled} onChange={(e) => set(e.target.checked, s.send)} /> <b>{tx("MCP sunucusu açık")}</b> <span className={"mcpdot" + (s.running ? " on" : "")}>{s.running ? tx("çalışıyor · port") + s.port : tx("kapalı")}</span></label>
          <label className="mcprow"><input type="checkbox" checked={s.send} onChange={(e) => set(s.enabled, e.target.checked)} /> {tx("Mesaj göndermeye izin ver")} <span className="muted">{tx("(kapalıysa yalnızca okuma)")}</span></label>
          {s.enabled && (<>
            <h3>{tx("Claude Code'a ekle")}</h3>
            <pre className="mcpcode">{s.command}</pre>
            <button className="pill" onClick={() => copy("cmd", s.command)}>{copied === "cmd" ? tx("Kopyalandı ✓") : tx("Komutu kopyala")}</button>
            <h3>{tx("Ya da JSON ayarı (.mcp.json)")}</h3>
            <pre className="mcpcode">{json}</pre>
            <button className="pill" onClick={() => copy("json", json)}>{copied === "json" ? tx("Kopyalandı ✓") : tx("JSON'u kopyala")}</button>
            <h3>{tx("Araçlar")}</h3>
            <p className="muted">list_chats · get_unread · read_messages · search_messages · mark_read · send_message · whatsapp_status</p>
            <p className="muted">{tx("Jeton gizlidir; sızdığını düşünürsen yenile (eski bağlantılar çalışmaz).")}</p>
            <button className="pill" onClick={() => invoke<Mcp>("mcp_regen").then(setS)}>Jetonu yenile</button>
          </>)}
        </>)}
        {err && <p style={{ color: "#ff6b6b" }}>{err}</p>}
      </div>
    </div>
  );
}
