import { useEffect, useState } from "react";
import { checkUpdate, installUpdate, type UpdateInfo } from "../updater";
import { Icon } from "./Icon";
import { tx } from "../i18n";

/** Açılışta (ve sonra 6 saatte bir) yeni sürümü denetler; varsa altta küçük bir şerit gösterir. */
export function UpdateBanner() {
  const [u, setU] = useState<UpdateInfo | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const [hide, setHide] = useState(false);
  useEffect(() => {
    let alive = true;
    const run = () => checkUpdate().then((r) => alive && r && setU(r));
    const t = window.setTimeout(run, 8000), iv = window.setInterval(run, 6 * 3600e3);
    const manual = (e: Event) => { const r = (e as CustomEvent).detail as UpdateInfo | undefined; if (r) { setU(r); setHide(false); } };
    window.addEventListener("update-found", manual);
    return () => { alive = false; clearTimeout(t); clearInterval(iv); window.removeEventListener("update-found", manual); };
  }, []);
  if (!u || hide) return null;
  return (
    <div className="upd-banner">
      <Icon name="download" size={18} />
      <div className="upd-t"><b>{tx("Yeni sürüm var: {0}", u.version)}</b><small>{err || (pct === null ? tx("Güncelle ve yeniden başlat") : pct < 0 ? tx("İndiriliyor…") : `${tx("İndiriliyor…")} ${pct}%`)}</small></div>
      {pct === null ? <>
        <button className="pill" onClick={() => setHide(true)}>{tx("Sonra")}</button>
        <button className="pill primary" onClick={() => { setPct(-1); setErr(""); installUpdate(u.update, setPct).catch((e) => { setPct(null); setErr(String(e)); }); }}>{tx("Güncelle")}</button>
      </> : <div className="upd-bar"><i style={{ width: Math.max(pct, 5) + "%" }} /></div>}
    </div>
  );
}
