import { useMemo, useState } from "react";
import { Icon } from "./Icon";
import { tx, getLang } from "../i18n";

const pad = (n: number) => String(n).padStart(2, "0");
const loc = () => (getLang() === "tr" ? "tr-TR" : "en-US");

/** Takvim + saat seçici. `value`: ms (epoch) ya da null. */
export function DateTimePicker({ value, onChange }: { value: number | null; onChange: (t: number) => void }) {
  const base = value ? new Date(value) : new Date(Date.now() + 3600e3);
  const [view, setView] = useState(() => new Date(base.getFullYear(), base.getMonth(), 1));
  const [h, setH] = useState(base.getHours()), [m, setM] = useState(Math.round(base.getMinutes() / 5) * 5 % 60);
  const [day, setDay] = useState<Date>(new Date(base.getFullYear(), base.getMonth(), base.getDate()));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const emit = (d: Date, hh: number, mm: number) => onChange(new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm).getTime());
  const cells = useMemo(() => {
    const first = new Date(view.getFullYear(), view.getMonth(), 1);
    const lead = (first.getDay() + 6) % 7; // pazartesi başlangıç
    const dim = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    return [...Array(lead).fill(null), ...Array.from({ length: dim }, (_, i) => new Date(view.getFullYear(), view.getMonth(), i + 1))] as (Date | null)[];
  }, [view]);
  const wd = useMemo(() => Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(loc(), { weekday: "narrow" })), []);
  const step = (dh: number, dm: number) => {
    let mm = m + dm, hh = h + dh;
    if (mm >= 60) { mm -= 60; hh++; } if (mm < 0) { mm += 60; hh--; }
    hh = (hh + 24) % 24; setH(hh); setM(mm); emit(day, hh, mm);
  };
  const pick = (d: Date) => { setDay(d); emit(d, h, m); };
  const sel = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
  const diff = sel - Date.now();
  const rel = diff <= 0 ? tx("Geçmiş bir zaman") : diff < 3600e3 ? tx("{0} dk sonra", Math.round(diff / 60e3)) : diff < 86400e3 ? tx("{0} sa {1} dk sonra", Math.floor(diff / 3600e3), Math.round((diff % 3600e3) / 60e3)) : tx("{0} gün sonra", Math.round(diff / 86400e3));
  return (
    <div className="dtp">
      <div className="dtp-cal">
        <div className="dtp-head">
          <button className="icon" onClick={() => setView(new Date(view.getFullYear(), view.getMonth() - 1, 1))}><Icon name="down" size={16} style={{ transform: "rotate(90deg)" }} /></button>
          <b>{view.toLocaleDateString(loc(), { month: "long", year: "numeric" })}</b>
          <button className="icon" onClick={() => setView(new Date(view.getFullYear(), view.getMonth() + 1, 1))}><Icon name="down" size={16} style={{ transform: "rotate(-90deg)" }} /></button>
        </div>
        <div className="dtp-grid">
          {wd.map((w, i) => <span key={i} className="dtp-wd">{w}</span>)}
          {cells.map((d, i) => d ? (
            <button key={i} disabled={d < today} className={"dtp-d" + (d.getTime() === today.getTime() ? " today" : "") + (d.getTime() === day.getTime() ? " sel" : "")} onClick={() => pick(d)}>{d.getDate()}</button>
          ) : <span key={i} />)}
        </div>
      </div>
      <div className="dtp-time">
        <div className="dtp-col"><button className="icon" onClick={() => step(1, 0)}><Icon name="down" size={15} style={{ transform: "rotate(180deg)" }} /></button><input value={pad(h)} inputMode="numeric" onChange={(e) => { const v = Math.min(23, Math.max(0, parseInt(e.target.value.replace(/\D/g, "") || "0", 10))); setH(v); emit(day, v, m); }} /><button className="icon" onClick={() => step(-1, 0)}><Icon name="down" size={15} /></button></div>
        <b className="dtp-colon">:</b>
        <div className="dtp-col"><button className="icon" onClick={() => step(0, 5)}><Icon name="down" size={15} style={{ transform: "rotate(180deg)" }} /></button><input value={pad(m)} inputMode="numeric" onChange={(e) => { const v = Math.min(59, Math.max(0, parseInt(e.target.value.replace(/\D/g, "") || "0", 10))); setM(v); emit(day, h, v); }} /><button className="icon" onClick={() => step(0, -5)}><Icon name="down" size={15} /></button></div>
        <div className="dtp-quick">{[[0, 0, "Sabah"], [9, 0, "09:00"], [13, 0, "13:00"], [18, 0, "18:00"], [21, 0, "21:00"]].slice(1).map(([qh, qm]) => <button key={qh as number} className={h === qh && m === qm ? "on" : ""} onClick={() => { setH(qh as number); setM(qm as number); emit(day, qh as number, qm as number); }}>{pad(qh as number)}:{pad(qm as number)}</button>)}</div>
      </div>
      <div className={"dtp-sum" + (diff <= 0 ? " bad" : "")}><Icon name="clock" size={15} /> <span>{new Date(sel).toLocaleString(loc(), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false })}</span><small>{rel}</small></div>
    </div>
  );
}
