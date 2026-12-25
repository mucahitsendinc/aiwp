import { useCallback, useEffect, useRef } from "react";
import { api, on, fmtClock, type ChatMsg, type Msg } from "./api";

/** Akışlı AI çağrısı. `onDelta` her parça için çağrılır; tamamı döner. */
export function useAiRunner() {
  const handlers = useRef(new Map<string, (kind: string, text: string) => void>());
  useEffect(() => {
    const un = on<{ req: string; kind: string; text: string }>("ai://chunk", (p) => handlers.current.get(p.req)?.(p.kind, p.text));
    return () => { un.then((f) => f()); };
  }, []);
  const run = useCallback(async (messages: ChatMsg[], o: { system?: string; providerId?: string; onDelta?: (t: string) => void; reqRef?: (id: string) => void } = {}) => {
    const req = crypto.randomUUID();
    o.reqRef?.(req);
    if (o.onDelta) handlers.current.set(req, (k, t) => k === "delta" && o.onDelta!(t));
    try { return await api.aiRun(req, messages, { system: o.system, providerId: o.providerId }); }
    finally { handlers.current.delete(req); }
  }, []);
  return run;
}

export function transcript(msgs: Msg[], titleOf: (m: Msg) => string, limit = 120) {
  return msgs.slice(-limit).filter((m) => !m.deleted).map((m) => {
    const body = m.text || ({ image: "[fotoğraf]", video: "[video]", audio: "[ses]", ptt: "[sesli mesaj]", document: "[belge]", sticker: "[çıkartma]" } as Record<string, string>)[m.kind] || "";
    return `[${fmtClock(m.ts)}] ${m.from_me ? "Ben" : titleOf(m)}: ${body}`;
  }).join("\n");
}

export const SYSTEM_BASE =
  "Sen bir WhatsApp asistanısın. Kullanıcının sohbetlerini okuyup yardımcı olursun. Kısa, net ve kullanıcının diliyle (varsayılan Türkçe) cevap ver. Bilgi uydurma; sohbette olmayan şeyi söyleme.";
