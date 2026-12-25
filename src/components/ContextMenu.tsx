import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";

export type MenuItem =
  | { sep: true }
  | { label: string; icon?: IconName; fill?: boolean; onClick?: () => void; danger?: boolean; sub?: MenuItem[]; disabled?: boolean };

export function Menu({ x, y, items, header, onClose }: { x: number; y: number; items: MenuItem[]; header?: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y, ready: false });
  const [open, setOpen] = useState(-1);
  const [flip, setFlip] = useState(false);
  const [vShift, setVShift] = useState(0);
  const closeT = useRef<number>(0);
  const openSub = (i: number, el: HTMLElement | null) => {
    clearTimeout(closeT.current);
    if (el) { const r = el.getBoundingClientRect(); setFlip(r.right + 230 > window.innerWidth); }
    setVShift(0); setOpen(i);
  };
  const holdClose = () => { clearTimeout(closeT.current); closeT.current = window.setTimeout(() => setOpen(-1), 220); };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const m = 8;
    const nx = Math.max(m, Math.min(x, window.innerWidth - r.width - m));
    const ny = y + r.height + m > window.innerHeight ? Math.max(m, y - r.height) : y;
    setPos({ x: nx, y: Math.max(m, Math.min(ny, window.innerHeight - r.height - m)), ready: true });
  }, [x, y, open]);

  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const close = () => onClose();
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [onClose]);

  return createPortal(
    <div ref={ref} className="ctxmenu" style={{ left: pos.x, top: pos.y, visibility: pos.ready ? "visible" : "hidden" }} onContextMenu={(e) => e.preventDefault()}>
      {header}
      {items.map((it, i) =>
        "sep" in it ? <div key={i} className="ctx-sep" /> : (
          <div key={i} className="ctx-wrap" onMouseEnter={(e) => { if (it.sub) openSub(i, e.currentTarget); else holdClose(); }} onMouseLeave={() => it.sub && holdClose()}>
            <button className={"ctx-item" + (it.danger ? " danger" : "") + (open === i ? " open" : "")} disabled={it.disabled}
              onClick={(e) => { if (it.sub) openSub(i, e.currentTarget.parentElement); else { onClose(); it.onClick?.(); } }}>
              {it.icon ? <Icon name={it.icon} size={18} fill={it.fill} /> : <span className="ctx-ico" />}
              <span>{it.label}</span>
              {it.sub && <Icon name="down" size={14} style={{ marginLeft: "auto", transform: "rotate(-90deg)" }} />}
            </button>
            {it.sub && open === i && (
              <div className={"ctx-fly" + (flip ? " flip" : "")} ref={(el) => { if (el && vShift === 0) { const r = el.getBoundingClientRect(); const over = r.bottom + 8 - window.innerHeight; if (over > 0) setVShift(-over); } }} style={{ marginTop: vShift }} onMouseEnter={() => clearTimeout(closeT.current)} onMouseLeave={holdClose}>
                {it.sub.map((s, j) => "sep" in s ? <div key={j} className="ctx-sep" /> : (
                  <button key={j} className="ctx-item" onClick={() => { onClose(); s.onClick?.(); }}>{s.icon ? <Icon name={s.icon} size={18} fill={s.fill} /> : <span className="ctx-ico" />}<span>{s.label}</span></button>
                ))}
              </div>
            )}
          </div>
        ))}
    </div>,
    document.body,
  );
}
