import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, type Preview } from "../api";

const cache = new Map<string, Preview | null>();

export function firstUrl(text: string) {
  const m = text.match(/https?:\/\/[^\s<>]+/);
  return m ? m[0].replace(/[.,;:!?)]+$/, "") : "";
}

export function LinkCard({ url }: { url: string }) {
  const [p, setP] = useState<Preview | null | undefined>(cache.get(url));
  useEffect(() => {
    if (cache.has(url)) return setP(cache.get(url));
    let live = true;
    api.linkPreview(url).catch(() => null).then((r) => { cache.set(url, r); if (live) setP(r); });
    return () => { live = false; };
  }, [url]);
  if (!p) return null;
  return (
    <div className="linkcard" onClick={() => openUrl(url).catch(() => {})}>
      {p.image && <img src={p.image} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = "none")} />}
      <div className="lc-body">
        <b>{p.title}</b>
        {p.description && <span>{p.description}</span>}
        <small>{p.site}</small>
      </div>
    </div>
  );
}
