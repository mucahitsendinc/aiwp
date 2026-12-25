import { useEffect, useMemo, useRef, useState } from "react";
import { api, fileUrl } from "../api";
import { Icon } from "./Icon";
import { tx } from "../i18n";

export const isImagePath = (p: string) => /\.(png|jpe?g|webp|bmp)$/i.test(p);
export const isMediaPath = (p: string) => /\.(png|jpe?g|webp|bmp|gif|mp4|mov|m4v|webm)$/i.test(p);

type Tool = "pen" | "ellipse" | "text" | "blur" | "crop";
const COLORS = ["#ffffff", "#ef2b3a", "#ffd23f", "#21c063", "#3b8cf0", "#000000"];
const MAX = 2048;

const I = (d: string) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const TOOL_ICON: Record<Tool, React.ReactElement> = {
  crop: I("M6 2v14a2 2 0 0 0 2 2h14 M2 6h14a2 2 0 0 1 2 2v14"),
  pen: I("M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"),
  ellipse: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><ellipse cx="12" cy="12" rx="9" ry="6.5" /></svg>,
  text: I("M4 7V4h16v3 M9 20h6 M12 4v16"),
  blur: I("M12 3s6 6.2 6 10.5a6 6 0 0 1-12 0C6 9.2 12 3 12 3z"),
};
const TOOL_NAME: Record<Tool, string> = { crop: tx("Kırp"), pen: tx("Çiz"), ellipse: "Daire", text: "Metin", blur: tx("Bulanıklaştır") };

type Item = { path: string; image: boolean; caption: string; canvas?: HTMLCanvasElement; undo: ImageData[]; dirty: boolean };

export function MediaEditor({ files, chat, onSend, onClose }: { files: string[]; chat: string; onSend: (items: { path: string; caption: string }[]) => Promise<void>; onClose: () => void }) {
  const [items, setItems] = useState<Item[]>(() => files.map((p) => ({ path: p, image: isImagePath(p), caption: "", undo: [], dirty: false })));
  const [idx, setIdx] = useState(0);
  const [tool, setTool] = useState<Tool | "">("");
  const [color, setColor] = useState(COLORS[1]);
  const [size, setSize] = useState(2);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [rev, setRev] = useState(0);
  const [textAt, setTextAt] = useState<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [crop, setCrop] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; snap?: ImageData; last?: { x: number; y: number } } | null>(null);
  const cur = items[idx];

  const patch = (i: number, p: Partial<Item>) => setItems((a) => a.map((x, j) => (j === i ? { ...x, ...p } : x)));

  // Görseli çalışma tuvaline yükle
  useEffect(() => {
    const it = items[idx];
    if (!it || !it.image || it.canvas) { setRev((r) => r + 1); return; }
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      patch(idx, { canvas: c }); setRev((r) => r + 1);
    };
    // data: URL kullan: asset:// kaynaklı görsel tuvali "kirletir" ve piksel okuma/çizim hata verir
    img.onerror = () => { setErr(tx("Görsel yüklenemedi")); };
    api.readDataUrl(it.path).then((u) => { img.src = u; }).catch((e) => setErr(String(e)));
  }, [idx, items.length]);

  // Ekrandaki tuvali güncelle
  useEffect(() => {
    const c = cur?.canvas, v = view.current;
    if (!c || !v) return;
    v.width = c.width; v.height = c.height;
    v.getContext("2d")!.drawImage(c, 0, 0);
  }, [cur?.canvas, rev, idx]);

  const redraw = () => { const c = cur?.canvas, v = view.current; if (c && v) { if (v.width !== c.width || v.height !== c.height) { v.width = c.width; v.height = c.height; } v.getContext("2d")!.drawImage(c, 0, 0); } };
  const snapshot = () => {
    const c = cur.canvas!;
    try { const s = c.getContext("2d")!.getImageData(0, 0, c.width, c.height); patch(idx, { undo: [...cur.undo.slice(-7), s], dirty: true }); }
    catch { patch(idx, { dirty: true }); }
  };
  const undo = () => {
    const c = cur?.canvas; if (!c || !cur.undo.length) return;
    const s = cur.undo[cur.undo.length - 1];
    c.width = s.width; c.height = s.height; c.getContext("2d")!.putImageData(s, 0, 0);
    patch(idx, { undo: cur.undo.slice(0, -1), dirty: cur.undo.length > 1 }); setRev((r) => r + 1);
  };

  const pos = (e: React.PointerEvent | React.MouseEvent) => {
    const v = view.current!, r = v.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * v.width, y: ((e.clientY - r.top) / r.height) * v.height, px: e.clientX - r.left, py: e.clientY - r.top };
  };
  const lw = () => (cur.canvas!.width / 800) * [3, 6, 12][size];

  const onDown = (e: React.PointerEvent) => {
    if (!cur?.canvas || !tool) return;
    const p = pos(e);
    if (tool === "text") { setTextAt({ x: p.x, y: p.y, cx: p.px, cy: p.py }); return; }
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    if (tool === "crop") { drag.current = { x: p.px, y: p.py }; setCrop({ x: p.px, y: p.py, w: 0, h: 0 }); return; }
    snapshot();
    const ctx = cur.canvas.getContext("2d")!;
    drag.current = { x: p.x, y: p.y, last: { x: p.x, y: p.y }, snap: tool === "ellipse" ? ctx.getImageData(0, 0, cur.canvas.width, cur.canvas.height) : undefined };
    if (tool === "pen") { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p.x, p.y, lw() / 2, 0, 7); ctx.fill(); redraw(); }
    if (tool === "blur") { pixelate(p.x, p.y); redraw(); }
  };
  const pixelate = (x: number, y: number) => {
    const c = cur.canvas!, ctx = c.getContext("2d")!;
    const r = (c.width / 800) * [18, 32, 52][size];
    const s = Math.ceil(r * 2), t = Math.max(2, Math.round(s / 12));
    const tmp = document.createElement("canvas"); tmp.width = t; tmp.height = t;
    const tc = tmp.getContext("2d")!; tc.imageSmoothingEnabled = true;
    tc.drawImage(c, x - r, y - r, s, s, 0, 0, t, t);
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.clip(); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, t, t, x - r, y - r, s, s); ctx.restore();
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || !cur?.canvas) return;
    const p = pos(e);
    if (tool === "crop") { setCrop({ x: Math.min(d.x, p.px), y: Math.min(d.y, p.py), w: Math.abs(p.px - d.x), h: Math.abs(p.py - d.y) }); return; }
    const ctx = cur.canvas.getContext("2d")!;
    if (tool === "pen" && d.last) {
      ctx.strokeStyle = color; ctx.lineWidth = lw(); ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.beginPath(); ctx.moveTo(d.last.x, d.last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); d.last = { x: p.x, y: p.y };
    } else if (tool === "blur" && d.last) {
      const dx = p.x - d.last.x, dy = p.y - d.last.y, n = Math.ceil(Math.hypot(dx, dy) / 6) || 1;
      for (let i = 1; i <= n; i++) pixelate(d.last.x + (dx * i) / n, d.last.y + (dy * i) / n);
      d.last = { x: p.x, y: p.y };
    } else if (tool === "ellipse" && d.snap) {
      ctx.putImageData(d.snap, 0, 0);
      ctx.strokeStyle = color; ctx.lineWidth = lw();
      ctx.beginPath(); ctx.ellipse((d.x + p.x) / 2, (d.y + p.y) / 2, Math.abs(p.x - d.x) / 2, Math.abs(p.y - d.y) / 2, 0, 0, 7); ctx.stroke();
    }
    redraw();
  };
  const onUp = () => { drag.current = null; };

  const guard = (f: (e: React.PointerEvent) => void) => (e: React.PointerEvent) => { try { f(e); } catch (x) { setErr(tx("Düzenleme hatası:") + String(x)); } };

  const applyCrop = () => {
    const c = cur.canvas, v = view.current; if (!c || !v || !crop || crop.w < 8 || crop.h < 8) { setCrop(null); return; }
    const r = v.getBoundingClientRect(), k = c.width / r.width;
    const sx = Math.round(crop.x * k), sy = Math.round(crop.y * k), sw = Math.round(crop.w * k), sh = Math.round(crop.h * k);
    snapshot();
    const n = document.createElement("canvas"); n.width = sw; n.height = sh;
    n.getContext("2d")!.drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
    c.width = sw; c.height = sh; c.getContext("2d")!.drawImage(n, 0, 0);
    setCrop(null); setTool(""); setRev((x) => x + 1);
  };
  const rotate = () => {
    const c = cur.canvas; if (!c) return;
    snapshot();
    const n = document.createElement("canvas"); n.width = c.height; n.height = c.width;
    const x = n.getContext("2d")!; x.translate(n.width, 0); x.rotate(Math.PI / 2); x.drawImage(c, 0, 0);
    c.width = n.width; c.height = n.height; c.getContext("2d")!.drawImage(n, 0, 0); setRev((r) => r + 1);
  };
  const commitText = (t: string) => {
    const at = textAt; setTextAt(null);
    if (!at || !t.trim() || !cur.canvas) return;
    snapshot();
    const c = cur.canvas, ctx = c.getContext("2d")!;
    const fs = (c.width / 800) * [28, 44, 70][size];
    ctx.font = `700 ${fs}px -apple-system, "Helvetica Neue", sans-serif`; ctx.textBaseline = "top";
    ctx.lineWidth = fs / 8; ctx.strokeStyle = color === "#000000" ? "#fff" : "rgba(0,0,0,.7)"; ctx.lineJoin = "round"; ctx.fillStyle = color;
    t.split("\n").forEach((ln, i) => { ctx.strokeText(ln, at.x, at.y + i * fs * 1.15); ctx.fillText(ln, at.x, at.y + i * fs * 1.15); });
    redraw(); setRev((r) => r + 1);
  };

  const sendRef = useRef<() => void>(() => {});
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !el.classList.contains("me-cap")) || el.tagName === "SELECT")) return;
      e.preventDefault(); sendRef.current();
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, []);
  const send = async () => {
    setBusy(true);
    try {
      const out: { path: string; caption: string }[] = [];
      for (const it of items) {
        if (it.image && it.canvas && it.dirty) {
          const blob: Blob = await new Promise((res) => it.canvas!.toBlob((b) => res(b!), "image/jpeg", 0.92));
          const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
          out.push({ path: await api.saveTemp("duzenlenmis.jpg", bytes), caption: it.caption });
        } else out.push({ path: it.path, caption: it.caption });
      }
      await onSend(out);
    } finally { setBusy(false); }
  };
  sendRef.current = () => { if (!busy) send(); };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const nm = useMemo(() => (p: string) => p.split("/").pop() || p, []);
  if (!cur) return null;
  return (
    <div className="modal medit" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="me-card">
        <header>
          <button className="icon" onClick={onClose} title={tx("Kapat")}><Icon name="x" size={22} /></button>
          <div className="me-tools">
            {cur.image && (Object.keys(TOOL_NAME) as Tool[]).map((t) => (
              <button key={t} className={tool === t ? "on" : ""} title={TOOL_NAME[t]} onClick={() => { setTool(tool === t ? "" : t); setCrop(null); setTextAt(null); }}>{TOOL_ICON[t]}<span>{TOOL_NAME[t]}</span></button>
            ))}
            {cur.image && <button title={tx("Döndür")} onClick={rotate}><Icon name="refresh" size={20} /><span>{tx("Döndür")}</span></button>}
            {cur.image && <button title="Geri al (Cmd+Z)" disabled={!cur.undo.length} onClick={undo}><Icon name="back" size={20} /><span>Geri al</span></button>}
          </div>
          <span style={{ width: 40 }} />
        </header>
        {cur.image && tool && tool !== "crop" && (
          <div className="me-opts">
            {COLORS.map((c) => <button key={c} className={"clr" + (c === color ? " on" : "")} style={{ background: c }} onClick={() => setColor(c)} />)}
            <span className="sep" />
            {[0, 1, 2].map((s) => <button key={s} className={"sz" + (s === size ? " on" : "")} onClick={() => setSize(s)}><i style={{ width: 6 + s * 5, height: 6 + s * 5 }} /></button>)}
          </div>
        )}
        {crop && crop.w > 8 && <div className="me-opts"><button className="pill" onClick={applyCrop}>{tx("Kırpmayı uygula")}</button><button className="pill" onClick={() => setCrop(null)}>{tx("İptal")}</button></div>}
        {err && <div className="ip-err" style={{ margin: "0 18px" }}>{err}</div>}
        <div className="me-stage" ref={wrap}>
          {cur.image ? (
            <div className={"me-canvas " + (tool ? "tool-" + tool : "")}>
              <canvas ref={view} onMouseDown={(e) => { if (tool === "text") e.preventDefault(); }} onPointerDown={guard(onDown)} onPointerMove={guard(onMove)} onPointerUp={onUp} onPointerCancel={onUp} />
              {crop && <div className="me-crop" style={{ left: crop.x, top: crop.y, width: crop.w, height: crop.h }} />}
              {textAt && <textarea autoFocus ref={(el) => { if (el) setTimeout(() => el.focus(), 30); }} className="me-text" style={{ left: textAt.cx, top: textAt.cy, color }} placeholder="Metin yaz"
                onBlur={(e) => commitText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setTextAt(null); } else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commitText(e.currentTarget.value); } }} />}
              {!cur.canvas && <div className="vw-load"><Icon name="refresh" size={30} className="spin" /></div>}
            </div>
          ) : /\.(mp4|mov|m4v|webm)$/i.test(cur.path) ? <video src={fileUrl(cur.path)} controls /> : <img src={fileUrl(cur.path)} />}
        </div>
        {items.length > 1 && (
          <div className="me-strip">
            {items.map((it, i) => (
              <button key={it.path + i} className={i === idx ? "on" : ""} onClick={() => { setIdx(i); setTool(""); setCrop(null); }} title={nm(it.path)}>
                {it.image ? <img src={fileUrl(it.path)} /> : <Icon name="video" size={20} />}
                <span className="x" onClick={(e) => { e.stopPropagation(); if (items.length === 1) return onClose(); setItems((a) => a.filter((_, j) => j !== i)); setIdx(Math.max(0, i - 1)); }}>×</span>
              </button>
            ))}
          </div>
        )}
        <footer>
          <input className="me-cap" placeholder={tx("Başlık ekle…")} value={cur.caption} onChange={(e) => patch(idx, { caption: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <small className="muted">{chat.endsWith("@g.us") ? "Gruba" : tx("Kişiye")} {tx("gönderilecek")}</small>
          <button className="sendbtn" disabled={busy} onClick={send} title={tx("Gönder")}><Icon name="send" size={22} /></button>
        </footer>
      </div>
    </div>
  );
}
