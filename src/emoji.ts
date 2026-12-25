import raw from "./data/emoji-tr.json";
import { tx } from "./i18n";

export type Emoji = { e: string; n: string; k: string; g: number };
export const EMOJIS = raw as Emoji[];

export const GROUPS: { id: number; name: string }[] = [
  { id: 0, name: tx("Yüzler ve duygular") },
  { id: 1, name: tx("İnsanlar") },
  { id: 3, name: tx("Hayvanlar ve doğa") },
  { id: 4, name: tx("Yiyecek ve içecek") },
  { id: 5, name: tx("Seyahat ve yerler") },
  { id: 6, name: "Etkinlikler" },
  { id: 7, name: "Nesneler" },
  { id: 8, name: "Semboller" },
  { id: 9, name: "Bayraklar" },
];

const tr = (s: string) => s.toLocaleLowerCase("tr");
const INDEX = EMOJIS.map((x) => ({ x, n: tr(x.n), words: tr(x.k).split(" ") }));

/** Türkçe ad / anahtar kelimeyle emoji arar (baştan eşleşme öncelikli). */
export function searchEmoji(q: string, limit = 60): Emoji[] {
  const s = tr(q.trim());
  if (!s) return [];
  const scored: [number, Emoji][] = [];
  for (const it of INDEX) {
    let sc = 0;
    if (it.n === s) sc = 100;
    else if (it.n.startsWith(s)) sc = 80;
    else if (it.words.some((w) => w.startsWith(s))) sc = 60;
    else if (it.n.includes(s)) sc = 40;
    else if (it.words.some((w) => w.includes(s))) sc = 20;
    if (sc) scored.push([sc, it.x]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, limit).map((s) => s[1]);
}

const KEY = "aiwp.recent.emoji";
export const recentEmoji = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
export function pushRecent(e: string) {
  const l = [e, ...recentEmoji().filter((x) => x !== e)].slice(0, 32);
  localStorage.setItem(KEY, JSON.stringify(l));
}
