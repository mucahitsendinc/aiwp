// Bildirim sesleri: dahili (WebAudio ile üretilir, dosya gerekmez) + kullanıcının yüklediği özel sesler.
export type Custom = { id: string; name: string; data: string };
export type SndCfg = { on: boolean; vol: number; def: string; groups: boolean; remind: string; custom: Custom[]; chats: Record<string, string> };
export const BUILTIN = [
  { id: "pop", name: "Pop" }, { id: "chime", name: "Chime" }, { id: "marimba", name: "Marimba" },
  { id: "drop", name: "Drop" }, { id: "retro", name: "Retro 8‑bit" }, { id: "bell", name: "Bell" },
];
const K = "aiwp.snd";
const DEF: SndCfg = { on: true, vol: 0.7, def: "pop", groups: true, remind: "bell", custom: [], chats: {} };
export function loadSnd(): SndCfg { try { return { ...DEF, ...JSON.parse(localStorage.getItem(K) || "{}") }; } catch { return { ...DEF }; } }
export function saveSnd(c: SndCfg) { localStorage.setItem(K, JSON.stringify(c)); window.dispatchEvent(new CustomEvent("snd-changed")); }
export const setChatSound = (jid: string, v: string) => { const c = loadSnd(); if (!v || v === "default") delete c.chats[jid]; else c.chats[jid] = v; saveSnd(c); };

let ctx: AudioContext | null = null;
const ac = () => (ctx ||= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)());
function tone(f: number, t0: number, dur: number, vol: number, type: OscillatorType = "sine", glide?: number) {
  const a = ac(), o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t0); if (glide) o.frequency.exponentialRampToValueAtTime(glide, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination); o.start(t0); o.stop(t0 + dur + 0.02);
}
function synth(id: string, v: number) {
  const a = ac(); const t = a.currentTime + 0.01;
  switch (id) {
    case "chime": tone(1318, t, .5, .35 * v); tone(1760, t + .14, .6, .3 * v); tone(2093, t + .28, .8, .22 * v); break;
    case "marimba": [523, 659, 784].forEach((f, i) => tone(f, t + i * .09, .35, .4 * v, "triangle")); break;
    case "drop": tone(1200, t, .22, .45 * v, "sine", 380); break;
    case "retro": [880, 1175, 1568].forEach((f, i) => tone(f, t + i * .07, .08, .22 * v, "square")); break;
    case "bell": tone(880, t, 1.1, .35 * v); tone(1760, t, .8, .18 * v); tone(2637, t, .5, .1 * v); break;
    default: tone(700, t, .09, .45 * v, "sine", 1100); tone(1100, t + .07, .12, .3 * v, "sine", 1500); // pop
  }
}
let last = 0;
/** id: dahili ad ya da özel ses kimliği. */
export function playSound(id: string, vol?: number) {
  const c = loadSnd(); const v = vol ?? c.vol;
  try {
    const cu = c.custom.find((x) => x.id === id);
    if (cu) { const au = new Audio(cu.data); au.volume = Math.min(1, v); au.play().catch(() => {}); return; }
    if (ac().state === "suspended") ac().resume();
    synth(BUILTIN.some((b) => b.id === id) ? id : "pop", v);
  } catch { /* ses çalınamadı */ }
}
/** Gelen mesaj için çal: sohbete özel ayar > varsayılan. */
export function playForChat(jid: string, isGroup: boolean, muted: boolean) {
  const c = loadSnd(); if (!c.on || muted) return;
  const o = c.chats[jid]; if (o === "off") return;
  if (isGroup && !c.groups && !o) return;
  const now = Date.now(); if (now - last < 700) return; last = now;
  playSound(o || c.def);
}
export const playReminder = () => { const c = loadSnd(); if (c.on) playSound(c.remind); };
export const soundName = (c: SndCfg, id: string) => BUILTIN.find((b) => b.id === id)?.name || c.custom.find((x) => x.id === id)?.name || id;
