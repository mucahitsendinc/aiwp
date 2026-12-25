export type Xl = { on: boolean; lang: string };
export const LANGS = ["İngilizce", "Almanca", "Fransızca", "İspanyolca", "İtalyanca", "Rusça", "Arapça", "Farsça", "Çince", "Japonca", "Korece", "Portekizce", "Hollandaca", "Lehçe", "Ukraynaca", "Azerbaycan Türkçesi"];
const XK = "aiwp.xl", CK = "aiwp.xcache";
const rd = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) || "") as T; } catch { return d; } };
export const getXl = (chat: string): Xl => rd<Record<string, Xl>>(XK, {})[chat] || { on: false, lang: "İngilizce" };
export const setXl = (chat: string, x: Xl) => { const a = rd<Record<string, Xl>>(XK, {}); a[chat] = x; localStorage.setItem(XK, JSON.stringify(a)); };
export const cacheGet = (): Record<string, string> => rd<Record<string, string>>(CK, {});
export const cachePut = (add: Record<string, string>) => {
  const all = { ...cacheGet(), ...add }; const keys = Object.keys(all);
  if (keys.length > 3000) for (const k of keys.slice(0, keys.length - 3000)) delete all[k];
  localStorage.setItem(CK, JSON.stringify(all));
};
type Run = (m: { role: "user" | "assistant"; content: string }[], o?: { system?: string }) => Promise<string>;

/** Birden çok mesajı hedef dile çevirir (zaten hedef dildeyse aynen bırakır). */
export async function translateBatch(run: Run, items: { k: string; text: string }[], to: string): Promise<Record<string, string>> {
  const payload = items.map((x, i) => ({ i, text: x.text }));
  const r = await run([{ role: "user", content: JSON.stringify(payload) }], {
    system: `Sen bir çevirmensin. Kullanıcı JSON dizisi verecek: [{"i":0,"text":"..."}]. Her metni ${to} diline doğal ve akıcı şekilde çevir. Metin zaten ${to} ise aynen bırak. Emoji, link, sayı ve @etiketleri koru. Açıklama yazma. YALNIZCA şu biçimde JSON dizisi döndür: [{"i":0,"t":"çeviri"}]`,
  });
  const a = r.indexOf("["), b = r.lastIndexOf("]");
  const out: Record<string, string> = {};
  if (a < 0 || b < a) return out;
  try { for (const x of JSON.parse(r.slice(a, b + 1)) as { i: number; t: string }[]) { const it = items[x.i]; if (it && typeof x.t === "string") out[it.k] = x.t.trim(); } } catch { /* bozuk çıktı */ }
  return out;
}

export async function translateOne(run: Run, text: string, to: string, from = "Türkçe"): Promise<string> {
  const r = await run([{ role: "user", content: text }], {
    system: `Sen bir çevirmensin. Kullanıcının mesajını ${from} dilinden ${to} diline doğal, akıcı ve mesajlaşma üslubuna uygun şekilde çevir. Anlamı, tonu, emojileri, linkleri ve @etiketleri koru. Açıklama, tırnak veya not ekleme; YALNIZCA çeviriyi döndür.`,
  });
  return r.trim().replace(/^["“]|["”]$/g, "");
}

export async function detectLang(run: Run, samples: string[]): Promise<string | null> {
  const r = await run([{ role: "user", content: samples.join("\n---\n").slice(0, 1500) }], {
    system: `Verilen mesajların yazıldığı dili tespit et. YALNIZCA şu listeden birini Türkçe adıyla döndür, başka hiçbir şey yazma: ${LANGS.join(", ")}, Türkçe. Hiçbiri değilse en yakınını seç.`,
  });
  const t = r.trim().replace(/[.\s]+$/g, "");
  return LANGS.find((l) => t.toLowerCase().includes(l.toLowerCase())) || (/türkçe/i.test(t) ? "Türkçe" : null);
}
