import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "../api";
import type { Status } from "../api";
import { tx } from "../i18n";

export function Login({ status }: { status: Status }) {
  const code = status.state === "qr" ? status.code : "";
  const total = status.state === "qr" ? status.timeout_secs || 20 : 0;
  const [left, setLeft] = useState(total);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setBusy(false);
    setLeft(total);
    if (!code) return;
    const t = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [code, total]);

  const refresh = () => {
    setBusy(true);
    api.refreshQr().catch(() => setBusy(false));
  };
  const expired = left <= 0;

  return (
    <div className="login">
      <div className="login-card">
        <div className="brand">AIWP</div>
        {status.state === "qr" ? (
          <>
            <h1>{tx("WhatsApp'a bağlan")}</h1>
            <ol>
              <li>{tx("Telefonunda WhatsApp'ı aç")}</li>
              <li><b>{tx("Ayarlar → Bağlı Cihazlar → Cihaz Bağla")}</b></li>
              <li>{tx("Bu kodu okut")}</li>
            </ol>
            <div className={"qr" + (expired ? " expired" : "")}>
              <QRCodeSVG value={status.code} size={280} marginSize={2} />
              {expired && <div className="qr-over">{tx("Kodun süresi doldu")}</div>}
            </div>
            <div className="qr-actions">
              <span className="muted">{expired ? "Yenilemen gerekiyor" : tx("Kod {0} sn içinde yenilenir", left)}</span>
              <button className="btn" onClick={refresh} disabled={busy}>{busy ? "Yenileniyor…" : tx("QR'ı yenile")}</button>
            </div>
            <p className="muted">{tx("Oturumun bu bilgisayarda saklanır, tekrar okutman gerekmez.")}</p>
          </>
        ) : status.state === "logged_out" ? (
          <>
            <h1>{tx("Oturum kapatıldı")}</h1>
            <p className="muted">{tx("Yeniden bağlanmak için uygulamayı yeniden başlat.")}</p>
          </>
        ) : (
          <>
            <div className="spinner" />
            <h1>{status.state === "disconnected" ? tx("Bağlantı koptu, yeniden deneniyor…") : tx("Bağlanıyor…")}</h1>
          </>
        )}
      </div>
    </div>
  );
}
