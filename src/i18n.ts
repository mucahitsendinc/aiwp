// Tiny i18n layer. Source strings are Turkish and double as keys; other locales map key -> text.
// Add a language: create src/locales/<code>.json and register it in LANGS + LOCALES below.
import en from "./locales/en.json";

export const LANGS = [
  { code: "tr", name: "Türkçe" },
  { code: "en", name: "English" },
];
const LOCALES: Record<string, Record<string, string>> = { en };
const KEY = "aiwp.lang";

export function getLang(): string {
  const s = localStorage.getItem(KEY);
  if (s && LANGS.some((l) => l.code === s)) return s;
  return (navigator.language || "tr").toLowerCase().startsWith("tr") ? "tr" : "en";
}
export function setLang(code: string) {
  localStorage.setItem(KEY, code);
  location.reload();
}
const cur = getLang();
const dict = LOCALES[cur];
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
/** Translate a Turkish source string. Unknown keys fall back to the source text. */
export function tx(s: string, ...v: (string | number)[]): string {
  const r = dict ? dict[norm(s)] ?? s : s;
  return v.length ? r.replace(/\{(\d+)\}/g, (_, i) => String(v[+i] ?? "")) : r;
}
document.documentElement.lang = cur;
