import { tx } from "./i18n";
export type Sched = { id: string; chat: string; text: string; at: number };
export type Remind = { id: string; chat: string; msgId: string; text: string; at: number };
const SK = "aiwp.sched", RK = "aiwp.remind";
const rd = <T,>(k: string): T[] => { try { return JSON.parse(localStorage.getItem(k) || "[]"); } catch { return []; } };
const wr = (k: string, v: unknown) => { localStorage.setItem(k, JSON.stringify(v)); window.dispatchEvent(new CustomEvent("sched-changed")); };
export const listSched = (chat?: string) => rd<Sched>(SK).filter((s) => !chat || s.chat === chat).sort((a, b) => a.at - b.at);
export const addSched = (chat: string, text: string, at: number) => wr(SK, [...rd<Sched>(SK), { id: crypto.randomUUID(), chat, text, at }]);
export const removeSched = (id: string) => wr(SK, rd<Sched>(SK).filter((s) => s.id !== id));
export const addRemind = (chat: string, msgId: string, text: string, at: number) => wr(RK, [...rd<Remind>(RK), { id: crypto.randomUUID(), chat, msgId, text, at }]);
export const takeDue = <T extends { id: string; at: number }>(kind: "sched" | "remind", now = Date.now()): T[] => {
  const k = kind === "sched" ? SK : RK;
  const all = rd<T>(k); const due = all.filter((x) => x.at <= now);
  if (due.length) wr(k, all.filter((x) => x.at > now));
  return due;
};
export function presets(now = new Date()): { label: string; at: number }[] {
  const at = (d: Date, h: number, m = 0) => { const x = new Date(d); x.setHours(h, m, 0, 0); return x.getTime(); };
  const out: { label: string; at: number }[] = [{ label: tx("1 saat sonra"), at: now.getTime() + 3600e3 }];
  const eve = at(now, 18); if (eve > now.getTime() + 600e3) out.push({ label: tx("Bu akşam 18:00"), at: eve });
  const tm = new Date(now); tm.setDate(tm.getDate() + 1); out.push({ label: tx("Yarın 09:00"), at: at(tm, 9) });
  const mon = new Date(now); mon.setDate(mon.getDate() + ((8 - mon.getDay()) % 7 || 7)); out.push({ label: tx("Pazartesi 09:00"), at: at(mon, 9) });
  return out;
}
export const fmtAt = (t: number) => new Date(t).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
