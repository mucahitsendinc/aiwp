import { useEffect, useRef, useState } from "react";
import { api, fileUrl, on } from "../api";

const Person = ({ s }: { s: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8.6" r="4.3" /><path d="M3.6 21.5c0-4.5 3.8-7.2 8.4-7.2s8.4 2.7 8.4 7.2z" /></svg>
);
const Group = ({ s }: { s: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="3.7" /><circle cx="4.9" cy="9.6" r="2.6" /><circle cx="19.1" cy="9.6" r="2.6" /><path d="M5.2 20.5c0-3.7 2.8-5.9 6.8-5.9s6.8 2.2 6.8 5.9z" /><path d="M0.6 19.5c0-2.5 1.6-4.1 4.2-4.3-.9 1.1-1.4 2.6-1.4 4.3z" /><path d="M23.4 19.5c0-2.5-1.6-4.1-4.2-4.3.9 1.1 1.4 2.6 1.4 4.3z" /></svg>
);

const COLORS = ["#25a37f", "#2f8fc7", "#8a63d2", "#d4577f", "#d9822b", "#1f9d9d", "#6c63c7", "#c75a4f", "#5a74c9", "#9a7160"];

// ---- profil fotoğrafı önbelleği + sıralı istek kuyruğu (sunucuyu yormamak için)
const cache = new Map<string, string>(); // jid -> dosya yolu ("" = yok)
const waiters = new Map<string, Set<(p: string) => void>>();
const queue: string[] = [];
let running = 0;

function pump() {
  while (running < 2 && queue.length) {
    const jid = queue.shift()!;
    running++;
    api.profilePic(jid)
      .catch(() => "")
      .then((p) => { cache.set(jid, p); waiters.get(jid)?.forEach((f) => f(p)); })
      .finally(() => setTimeout(() => { running--; pump(); }, 120));
  }
}
function want(jid: string, cb: (p: string) => void) {
  if (cache.has(jid)) return cb(cache.get(jid)!);
  if (!waiters.has(jid)) waiters.set(jid, new Set());
  waiters.get(jid)!.add(cb);
  if (!queue.includes(jid)) { queue.push(jid); pump(); }
}
on<string>("wa://picture", (jid) => { cache.delete(jid); waiters.get(jid)?.forEach((f) => want(jid, f)); });

export function Avatar({ name, id, size = 49 }: { name: string; id: string; size?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pic, setPic] = useState(cache.get(id) || "");
  const [seen, setSeen] = useState(cache.has(id));

  useEffect(() => {
    setPic(cache.get(id) || "");
    setSeen(cache.has(id));
  }, [id]);

  useEffect(() => {
    const el = ref.current;
    if (!el || seen || id.startsWith("+")) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: "100px" });
    io.observe(el);
    return () => io.disconnect();
  }, [id, seen]);

  useEffect(() => {
    if (!seen || !id.includes("@")) return;
    let live = true;
    const cb = (p: string) => live && setPic(p);
    want(id, cb);
    return () => { live = false; waiters.get(id)?.delete(cb); };
  }, [seen, id]);

  const isGroup = id.endsWith("@g.us");
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const letters = name.replace(/[^\p{L}\p{N} ]/gu, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const named = !isGroup && letters && !/^\d+$/.test(letters) && !name.startsWith("+") && name !== "Bilinmeyen numara";

  return (
    <div ref={ref} className="avatar" style={{ width: size, height: size, background: pic ? "#2a3942" : named ? COLORS[h % COLORS.length] : "#4a5a63", fontSize: size * 0.4 }}>
      {pic ? <img src={fileUrl(pic)} alt="" draggable={false} loading="lazy" decoding="async" /> : named ? letters : (isGroup ? <Group s={size * 0.62} /> : <Person s={size * 0.6} />)}
    </div>
  );
}
