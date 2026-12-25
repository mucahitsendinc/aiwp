import { createContext, useContext } from "react";

/** Arama için katlama: küçük harf + Türkçe karakterleri sadeleştir (her zaman 1 karakter → 1 karakter). */
export function fold(s: string): string {
  let o = "";
  for (const ch of s) {
    const c = ch === "İ" || ch === "I" || ch === "ı" ? "i" : ch.toLowerCase();
    o += ({ ç: "c", ğ: "g", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" } as Record<string, string>)[c] ?? (c.length === 1 ? c : ch);
  }
  return o;
}

/** Aranan kelimenin geçtiği aralıklar. */
export function ranges(text: string, q: string): [number, number][] {
  const f = fold(q.trim());
  if (f.length < 2) return [];
  const t = fold(text);
  const out: [number, number][] = [];
  for (let i = t.indexOf(f); i >= 0; i = t.indexOf(f, i + f.length)) out.push([i, i + f.length]);
  return out;
}

export const SearchCtx = createContext("");
export const useSearchTerm = () => useContext(SearchCtx);

export function Hl({ text, q }: { text: string; q: string }) {
  const rs = ranges(text, q);
  if (!rs.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let last = 0;
  rs.forEach(([a, b], i) => { if (a > last) parts.push(text.slice(last, a)); parts.push(<mark key={i} className="hl-mark">{text.slice(a, b)}</mark>); last = b; });
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/** Sonuç satırı için eşleşmenin çevresinden kısa bir parça. */
export function snippet(text: string, q: string, width = 90): string {
  const t = text.replace(/\s+/g, " ");
  const rs = ranges(t, q);
  if (!rs.length || t.length <= width) return t;
  const start = Math.max(0, rs[0][0] - 24);
  return (start > 0 ? "…" : "") + t.slice(start, start + width) + (start + width < t.length ? "…" : "");
}
