import { useEffect, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { api, fileUrl, type Msg } from "../api";
import { Avatar } from "./Avatar";
import { Icon, Pause, Play } from "./Icon";
import { Menu } from "./ContextMenu";
import { copyImage } from "../clip";
import { tx } from "../i18n";

type Props = {
  items: Msg[]; startId: string; nameOf: (m: Msg) => string; avatarJid: (m: Msg) => string;
  onClose: () => void; onForward: (m: Msg) => void; onDelete: (m: Msg) => void; onReply: (m: Msg) => void;
};

export function MediaViewer({ items, startId, nameOf, avatarJid, onClose, onForward, onDelete, onReply }: Props) {
  const [idx, setIdx] = useState(Math.max(0, items.findIndex((m) => m.id === startId)));
  const [paths, setPaths] = useState<Record<string, string>>(() => Object.fromEntries(items.filter((m) => m.media_path).map((m) => [m.id, m.media_path])));
  const [err, setErr] = useState("");
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  const [note, setNote] = useState("");
  const strip = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [zm, setZm] = useState({ s: 1, x: 0, y: 0 });
  const zmRef = useRef(zm); zmRef.current = zm;
  const panning = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  useEffect(() => { setZm({ s: 1, x: 0, y: 0 }); }, [idx]);
  // (cx,cy): sahne merkezine göre imleç konumu; imlecin altındaki nokta sabit kalacak şekilde yakınlaştır
  const zoomTo = (ns: number, cx = 0, cy = 0) => setZm((z) => {
    const s2 = Math.min(8, Math.max(1, ns));
    if (s2 === 1) return { s: 1, x: 0, y: 0 };
    const k = s2 / z.s;
    return { s: s2, x: cx - (cx - z.x) * k, y: cy - (cy - z.y) * k };
  });
  useEffect(() => {
    const el = stage.current; if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!(e.target as HTMLElement).closest("img")) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const cx = e.clientX - r.left - r.width / 2, cy = e.clientY - r.top - r.height / 2;
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025));
      zoomTo(zmRef.current.s * f, cx, cy);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [idx]);
  const m = items[idx];
  const copyRef = useRef<() => void>(() => {});

  const ensure = (x?: Msg) => {
    if (!x || paths[x.id]) return;
    api.download(x.chat, x.id).then((p) => setPaths((s) => ({ ...s, [x.id]: p }))).catch((e) => setErr(String(e)));
  };
  useEffect(() => { setErr(""); [items[idx], items[idx - 1], items[idx + 1], items[idx + 2]].forEach(ensure); /* eslint-disable-next-line */ }, [idx]);
  useEffect(() => { strip.current?.querySelector(".on")?.scrollIntoView({ inline: "center", block: "nearest" }); }, [idx]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c" && !window.getSelection()?.toString()) { copyRef.current(); }
      else if (e.key === "ArrowLeft") setIdx((i) => Math.max(0, i - 1));
      else if (e.key === "ArrowRight") setIdx((i) => Math.min(items.length - 1, i + 1));
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [items.length, onClose]);

  if (!m) return null;
  const p = paths[m.id];
  const saveAs = async () => {
    if (!p) return;
    const ext = p.split(".").pop() || "bin";
    const dst = await save({ defaultPath: `AIWP-${m.id.slice(0, 8)}.${ext}` });
    if (dst) api.copyFile(p, dst).catch((e) => setErr(String(e)));
  };
  const copy = () => { if (!p) return; copyImage(fileUrl(p)).then(() => { setNote(tx("Panoya kopyalandı")); setTimeout(() => setNote(""), 1800); }).catch((e) => setErr(String(e))); };
  copyRef.current = () => { if (m.kind === "image") copy(); };
  const when = new Date(m.ts * 1000).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="viewer" onClick={onClose}>
      <header onClick={(e) => e.stopPropagation()}>
        <button className="icon" onClick={onClose}><Icon name="back" size={22} /></button>
        <Avatar name={nameOf(m)} id={avatarJid(m)} size={38} />
        <div className="vw-who"><b>{nameOf(m)}</b><small>{when}</small></div>
        <div className="vw-btns">
          <button className="icon round" title={tx("Kaydet")} onClick={saveAs}><Icon name="download" size={20} /></button>
          <button className="icon round" title={tx("İlet")} onClick={() => { onClose(); onForward(m); }}><Icon name="forward" size={20} /></button>
          <button className="icon round" title={tx("Benim için sil")} onClick={() => { onClose(); onDelete(m); }}><Icon name="trash" size={20} /></button>
        </div>
      </header>
      <div className="vw-stage" ref={stage} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (p) setCtx({ x: e.clientX, y: e.clientY }); }}>
        {idx > 0 && <button className="vw-nav l" onClick={() => setIdx(idx - 1)}><Icon name="down" size={26} style={{ transform: "rotate(90deg)" }} /></button>}
        {p ? (m.kind === "video" ? <VideoPlayer key={m.id} src={fileUrl(p)} /> : <img key={m.id} src={fileUrl(p)} draggable={false} className={"vw-img" + (zm.s > 1 ? " zoomed" : "")} style={{ transform: `translate(${zm.x}px, ${zm.y}px) scale(${zm.s})` }}
          onDoubleClick={(e) => { const r = stage.current!.getBoundingClientRect(); zoomTo(zm.s > 1 ? 1 : 2.5, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); }}
          onPointerDown={(e) => { if (zm.s > 1) { panning.current = { x: e.clientX, y: e.clientY, ox: zm.x, oy: zm.y, moved: false }; (e.target as HTMLElement).setPointerCapture(e.pointerId); } }}
          onPointerMove={(e) => { const d = panning.current; if (d) setZm((z) => ({ ...z, x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y })); }}
          onPointerUp={() => { panning.current = null; }} />)
          : <div className="vw-load">{err ? err : <Icon name="refresh" size={34} className="spin" />}</div>}
        {idx < items.length - 1 && <button className="vw-nav r" onClick={() => setIdx(idx + 1)}><Icon name="down" size={26} style={{ transform: "rotate(-90deg)" }} /></button>}
        {m.text && <div className="vw-cap">{m.text}</div>}
        {note && <div className="vw-note">{note}</div>}
        {m.kind === "image" && p && <div className="vw-zoom"><button onClick={() => zoomTo(zm.s / 1.4)} title={tx("Uzaklaştır")}>−</button><span onClick={() => zoomTo(1)} title={tx("Sığdır")}>{Math.round(zm.s * 100)}%</span><button onClick={() => zoomTo(zm.s * 1.4)} title={tx("Yakınlaştır")}>+</button></div>}
      </div>
      <footer onClick={(e) => e.stopPropagation()}>
        <div className="vw-strip" ref={strip}>
          {items.map((x, i) => (
            <button key={x.id} className={i === idx ? "on" : ""} onClick={() => setIdx(i)}>
              {paths[x.id] && x.kind === "image" ? <img src={fileUrl(paths[x.id])} loading="lazy" /> : <Icon name={x.kind === "video" ? "video" : "image"} size={20} />}
            </button>
          ))}
        </div>
        <span className="vw-count">{idx + 1} / {items.length}</span>
        <button className="vw-reply" onClick={() => { onClose(); onReply(m); }}><Icon name="reply" size={16} /> {tx("Yanıtla")}</button>
        <button className="btnp vw-done" onClick={onClose}>Bitti</button>
      </footer>
      {ctx && <Menu x={ctx.x} y={ctx.y} onClose={() => setCtx(null)} items={[
        ...(m.kind === "image" ? [{ label: tx("Kopyala"), icon: "copy" as const, onClick: copy }] : []),
        { label: tx("Yanıtla"), icon: "reply" as const, onClick: () => { onClose(); onReply(m); } },
        { label: tx("Farklı kaydet…"), icon: "download" as const, onClick: saveAs },
        { label: tx("İlet"), icon: "forward" as const, onClick: () => { onClose(); onForward(m); } },
      ]} />}
    </div>
  );
}

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];
const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function VideoPlayer({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(true);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);
  const [sp, setSp] = useState(0);
  const [hide, setHide] = useState(false);
  const timer = useRef<number>(0);
  const toggle = () => { const v = ref.current; if (!v) return; v.paused ? v.play() : v.pause(); };
  const poke = () => { setHide(false); clearTimeout(timer.current); timer.current = window.setTimeout(() => setHide(true), 2500); };
  useEffect(() => { poke(); return () => clearTimeout(timer.current); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === " ") { e.preventDefault(); toggle(); poke(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  return (
    <div className="vp" onMouseMove={poke} onClick={() => { toggle(); poke(); }}>
      <video ref={ref} src={src} autoPlay playsInline
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setCur(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} />
      {!playing && <span className="vbig"><Play size={40} /></span>}
      <div className={"vbar" + (hide && playing ? " hide" : "")} onClick={(e) => e.stopPropagation()}>
        <button onClick={toggle}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
        <span>{clock(cur)}</span>
        <input type="range" min={0} max={dur || 1} step={0.05} value={cur} onChange={(e) => { if (ref.current) ref.current.currentTime = +e.target.value; }} style={{ ["--p" as string]: `${dur ? (cur / dur) * 100 : 0}%` }} />
        <span>{clock(dur)}</span>
        <button className="sp" onClick={() => { const n = (sp + 1) % SPEEDS.length; setSp(n); if (ref.current) ref.current.playbackRate = SPEEDS[n]; }}>{SPEEDS[sp]}x</button>
      </div>
    </div>
  );
}
