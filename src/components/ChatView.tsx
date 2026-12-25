import { addTodo } from "../todos";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { addRemind, presets } from "../scheduler";
import { api, fileUrl, fmtDay, type Chat, type Member, type Msg } from "../api";
import type { Ap } from "../autopilot";
import { Avatar } from "./Avatar";
import { Bubble } from "./Bubble";
import { Composer } from "./Composer";
import { Icon } from "./Icon";
import { Menu, type MenuItem } from "./ContextMenu";
import { useAiRunner } from "../ai";
import { LANGS, cacheGet, cachePut, detectLang, getXl, setXl, translateBatch, type Xl } from "../xlate";
import { copyImage } from "../clip";
import { EmojiPicker } from "./EmojiPicker";
import { tx } from "../i18n";

const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

type Props = {
  chat: Chat; title: string; subtitle: string; isTyping?: boolean; messages: Msg[]; loaded: boolean; me: string; meName: string; focusId: string;
  who: (m: Msg) => { name: string; sub: string };
  onMore: () => void; hasMore: boolean; onRefresh: () => void;
  onAiAction: (action: string, m?: Msg) => void; ap: Ap; onAp: (p: Partial<Ap>) => void;
  draft: string; setDraft: (s: string, silent?: boolean) => void;
  urgency: number; urgencyReason: string; onClearUrgency: () => void;
  digest: { loading: boolean; summary: string; about_me: boolean; replies: string[]; tasks?: { text: string; from: string; msg: string }[]; err?: string } | null; onDigestClose: () => void;
  unreadAtOpen: number; members: string[]; groupMembers?: Member[]; onOpenInfo: () => void; quoteName: (m: Msg) => string; fmt: (s: string, rich?: boolean) => string;
  onChatMenu: (c: Chat, x: number, y: number) => void; onForward: (ms: Msg[]) => void; onInfo: (m: Msg) => void;
};

export function ChatView(p: Props) {
  const { unreadAtOpen, groupMembers, digest, onDigestClose, urgency, urgencyReason, onClearUrgency, members, onOpenInfo, quoteName, fmt, chat, title, subtitle, isTyping, messages, loaded, me, meName, focusId, who, onMore, hasMore, onRefresh, onAiAction, ap, onAp, draft, setDraft, onChatMenu, onForward, onInfo } = p;
  const box = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<Set<string> | null>(null);
  useEffect(() => { setSel(null); }, [chat.jid]);
  useEffect(() => { if (!sel) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") setSel(null); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [!!sel]); // eslint-disable-line
  const togglePick = (id: string) => setSel((s) => { const n = new Set(s || []); n.has(id) ? n.delete(id) : n.add(id); return n.size ? n : null; });
  const picked = () => messages.filter((x) => sel?.has(x.id) && !x.deleted);
  const inner = useRef<HTMLDivElement>(null);
  const [reply, setReply] = useState<Msg | null>(null);
  const [away, setAway] = useState(false);
  const seenLast = useRef("");
  const [below, setBelow] = useState(0);
  const msgsRef = useRef(messages); msgsRef.current = messages;
  const messagesRef = msgsRef;
  useEffect(() => {
    if (!away) { seenLast.current = messages[messages.length - 1]?.id || ""; setBelow(0); return; }
    const i = messages.findIndex((x) => x.id === seenLast.current);
    setBelow(i < 0 ? 0 : messages.slice(i + 1).filter((x) => !x.from_me && !x.deleted).length);
  }, [messages, away]);
  const toBottom = () => { const el = box.current; if (!el) return; stick.current = true; el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); };
  useEffect(() => {
    const h = (e: Event) => { const m = msgsRef.current.find((x) => x.id === (e as CustomEvent).detail.id); if (m) setReply(m); };
    window.addEventListener("reply-msg", h);
    return () => window.removeEventListener("reply-msg", h);
  }, []);
  const [drag, setDrag] = useState(false);
  const [editMsg, setEditMsg] = useState<Msg | null>(null);
  const [addedTasks, setAddedTasks] = useState<Set<string>>(new Set());
  const [pins, setPins] = useState<Msg[]>([]); const [pinIdx, setPinIdx] = useState(0);
  useEffect(() => { let ok = true; api.pinnedMessages(chat.jid).then((l) => { if (ok) setPins(l || []); }).catch(() => {}); return () => { ok = false; }; }, [chat.jid, messages]);
  const [dgOpen, setDgOpen] = useState(false);
  const runAi = useAiRunner();
  const [xl, setXlState] = useState<Xl>(() => getXl(chat.jid));
  const [xlOpen, setXlOpen] = useState(false);
  const [xlBusy, setXlBusy] = useState("");
  const [trs, setTrs] = useState<Record<string, string>>(() => cacheGet());
  const trBusy = useRef(false); const trFail = useRef(new Set<string>()); const xlWarned = useRef(false);
  useEffect(() => { setXlState(getXl(chat.jid)); setXlOpen(false); trFail.current = new Set(); }, [chat.jid]);
  const updXl = (p: Partial<Xl>) => { const n = { ...xl, ...p }; setXlState(n); setXl(chat.jid, n); };
  useEffect(() => {
    if (!xl.on || trBusy.current) return;
    const todo = messages.filter((x) => !x.from_me && !x.deleted && x.kind === "text" && x.text.trim().length > 1 && !(chat.jid + "|" + x.id in trs) && !trFail.current.has(x.id)).slice(-12);
    if (!todo.length) return;
    trBusy.current = true;
    const items = todo.map((x) => ({ k: chat.jid + "|" + x.id, text: x.text }));
    translateBatch(runAi, items, tx("Türkçe")).then((out) => {
      const add: Record<string, string> = {};
      for (const it of items) add[it.k] = out[it.k] ?? "";
      if (!Object.keys(out).length) todo.forEach((x) => trFail.current.add(x.id));
      cachePut(add); setTrs((p) => ({ ...p, ...add }));
    }).catch((e) => { todo.forEach((x) => trFail.current.add(x.id)); if (!xlWarned.current) { xlWarned.current = true; window.dispatchEvent(new CustomEvent("toast", { detail: tx("Çeviri yapılamadı:") + String(e).slice(0, 100) })); } })
      .finally(() => { trBusy.current = false; setTrs((p) => ({ ...p })); });
  }, [xl.on, messages, trs]); // eslint-disable-line
  // Sesli mesajlar: yazıya çevir (Whisper) sonra Türkçeye çevir
  const vBusy = useRef(false); const vFail = useRef(new Set<string>());
  useEffect(() => { vFail.current = new Set(); }, [chat.jid]);
  const [sttTick, setSttTick] = useState(0);
  const manualStt = useRef(new Set<string>());
  useEffect(() => { const f = (e: Event) => { const d = (e as CustomEvent).detail; if (d.chat === chat.jid) { manualStt.current.add(d.id); vFail.current.delete(d.id); setSttTick((n) => n + 1); } }; window.addEventListener("stt-req", f); return () => window.removeEventListener("stt-req", f); }, [chat.jid]);
  useEffect(() => {
    const auto = localStorage.getItem("aiwp.sttauto") === "1";
    if (vBusy.current) return;
    const m = [...messages].reverse().find((x) => !x.from_me && !x.deleted && (x.kind === "ptt" || x.kind === "audio") && !(chat.jid + "|" + x.id in trs) && !vFail.current.has(x.id) && (xl.on || (auto && Date.now() / 1000 - x.ts < 3 * 86400) || manualStt.current.has(x.id)));
    if (!m) return;
    vBusy.current = true;
    const k = chat.jid + "|" + m.id;
    (async () => {
      const path = await api.download(m.chat, m.id);
      const orig = (await api.transcribeAudio(path)).trim();
      if (!orig) { cachePut({ [k]: tx("(ses anlaşılamadı)") }); setTrs((p) => ({ ...p, [k]: tx("(ses anlaşılamadı)") })); return; }
      const out = xl.on ? await translateBatch(runAi, [{ k, text: orig }], tx("Türkçe")) : {};
      const tr = ((out as Record<string, string>)[k] || "").trim();
      const val = "🎙 " + orig + (tr && tr.toLowerCase() !== orig.toLowerCase() ? "\n→ " + tr : "");
      cachePut({ [k]: val }); setTrs((p) => ({ ...p, [k]: val }));
    })().catch((e) => { vFail.current.add(m.id); if (!xlWarned.current) { xlWarned.current = true; window.dispatchEvent(new CustomEvent("toast", { detail: tx("Sesli mesaj çevrilemedi:") + String(e).slice(0, 120) })); } })
      .finally(() => { vBusy.current = false; setTrs((p) => ({ ...p })); });
  }, [xl.on, messages, trs, sttTick]); // eslint-disable-line
  const autoDetect = async () => {
    setXlBusy(tx("Algılanıyor…"));
    try {
      const s = messages.filter((x) => !x.from_me && x.kind === "text" && x.text.length > 3).slice(-6).map((x) => x.text);
      if (!s.length) { setXlBusy(tx("Karşı tarafın yazdığı mesaj yok")); return; }
      const l = await detectLang(runAi, s);
      if (l && l !== "Türkçe") { updXl({ lang: l, on: true }); setXlBusy(tx("Algılandı:") + l); } else setXlBusy(l === "Türkçe" ? tx("Karşı taraf Türkçe yazıyor") : tx("Algılanamadı"));
    } catch (e) { setXlBusy(tx("Hata:") + String(e).slice(0, 80)); }
  };
  useEffect(() => { setDgOpen(false); }, [chat.jid]);
  useEffect(() => { setEditMsg(null); }, [chat.jid]);
  const [menu, setMenu] = useState<{ m: Msg; x: number; y: number } | null>(null);
  const [reactPicker, setReactPicker] = useState<{ m: Msg; x: number; y: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const stick = useRef(true);
  const anchor = useRef<{ h: number; top: number } | null>(null);
  const askedFor = useRef("");
  const moreBusy = useRef(false);
  const pendingGoto = useRef("");
  const focusDone = useRef("");
  const unreadDone = useRef("");
  const [divider, setDivider] = useState<{ chat: string; id: string; n: number } | null>(null);
  const tryGoto = useCallback((): boolean => {
    const id = pendingGoto.current;
    const el = id ? document.getElementById("m-" + id) : null;
    if (!el) return false;
    pendingGoto.current = "";
    stick.current = false;
    el.scrollIntoView({ block: "center" });
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 2600);
    return true;
  }, []);
  useEffect(() => {
    const h = (e: Event) => { pendingGoto.current = (e as CustomEvent).detail.id; if (!tryGoto()) { stick.current = false; if (hasMore) onMore(); else pendingGoto.current = ""; } };
    window.addEventListener("goto-msg", h);
    return () => window.removeEventListener("goto-msg", h);
  }, [tryGoto, hasMore, onMore]);

  useEffect(() => { setReply(null); stick.current = true; anchor.current = null; moreBusy.current = false; askedFor.current = ""; }, [chat.jid]);

  // Yeni mesaj / ilk yükleme: en alta in. Eski mesaj yüklenince konumu koru.
  useLayoutEffect(() => {
    const el = box.current;
    if (!focusId) focusDone.current = "";
    if (!el || !messages.length) return;
    if (!focusId && loaded && unreadDone.current !== chat.jid) {
      unreadDone.current = chat.jid;
      const inc = messages.filter((x) => !x.from_me && !x.deleted);
      const n = Math.min(unreadAtOpen, inc.length);
      if (n > 0 && n <= 25 && inc.length > 0 && messages.length > n) {
        const first = inc[inc.length - n];
        setDivider({ chat: chat.jid, id: first.id, n });
        stick.current = false;
        requestAnimationFrame(() => { const t = document.getElementById("m-" + first.id); const b = box.current; if (t && b) b.scrollTop += t.getBoundingClientRect().top - b.getBoundingClientRect().top - 70; });
      }
    }
    if (focusId && focusDone.current !== focusId) {
      // Aramadan gelen mesaj: yüklüyse ortala ve yanıp söndür; değilse yüklenene kadar eski mesajları getir
      pendingGoto.current = focusId; stick.current = false;
      if (tryGoto() || !hasMore) focusDone.current = focusId;
    } else if (anchor.current) {
      el.scrollTop = el.scrollHeight - anchor.current.h + anchor.current.top;
      anchor.current = null;
    } else if (stick.current) {
      el.scrollTop = el.scrollHeight;
    }
    moreBusy.current = false;
    if (pendingGoto.current) { anchor.current = null; if (!tryGoto() && hasMore) { onMore(); return; } if (!hasMore) pendingGoto.current = ""; return; }
    // Hâlâ en üstteysek (içerik kısa ya da yükleme bitti) zinciri sürdür.
    if (loaded && el.scrollTop < 160) requestAnimationFrame(() => loadMoreRef.current());
  }, [messages, focusId, loaded]);

  // Sohbet açılınca: okunmamış yoksa en alta in ve yazma alanına odaklan (geç yüklenen içerik için birkaç kez dene).
  useEffect(() => {
    if (!loaded || focusId) return;
    const go = () => { const el = box.current; if (el && stick.current && !pendingGoto.current) el.scrollTop = el.scrollHeight; };
    const ts = [0, 120, 400, 900].map((d) => window.setTimeout(go, d));
    const f = window.setTimeout(() => window.dispatchEvent(new CustomEvent("composer-focus", { detail: { chat: chat.jid } })), 80);
    return () => { ts.forEach(clearTimeout); clearTimeout(f); };
  }, [loaded, chat.jid]); // eslint-disable-line

  // Görsel/dalga formu gibi geç yüklenen içerik yüksekliği değiştirince alta yapışık kal.
  useEffect(() => {
    const el = box.current, inn = inner.current;
    if (!el || !inn) return;
    const ro = new ResizeObserver(() => { if (stick.current && !anchor.current) el.scrollTop = el.scrollHeight; });
    ro.observe(inn); ro.observe(el);
    return () => ro.disconnect();
  }, [chat.jid]);

  const loadMoreRef = useRef<() => void>(() => {});
  const loadMore = useCallback(() => {
    const el = box.current;
    if (!el || moreBusy.current) return;
    if (hasMore) {
      moreBusy.current = true;
      anchor.current = { h: el.scrollHeight, top: el.scrollTop };
      onMore();
    } else if (messages.length && askedFor.current !== messages[0].id) {
      // Yerelde bitti: telefondan daha eski mesajları iste.
      askedFor.current = messages[0].id;
      setAsking(true);
      api.loadOlder(chat.jid).catch(() => {}).finally(() => setTimeout(() => setAsking(false), 6000));
    }
  }, [hasMore, messages, chat.jid, onMore]);
  loadMoreRef.current = loadMore;

  // Sürükle-bırak: uygulama genelinde TEK dinleyici; hedef sohbet her zaman o an açık olan sohbet.
  const dropChat = useRef(chat.jid); dropChat.current = chat.jid;
  const dropRefresh = useRef(onRefresh); dropRefresh.current = onRefresh;
  useEffect(() => {
    type W = { __dropUn?: () => void; __dropToken?: number; __lastDrop?: { k: string; t: number } };
    const w = window as unknown as W;
    const token = (w.__dropToken = (w.__dropToken || 0) + 1);
    w.__dropUn?.(); w.__dropUn = undefined;
    import("@tauri-apps/api/webview").then(async ({ getCurrentWebview }) => {
      const u = await getCurrentWebview().onDragDropEvent(async (e) => {
        const t = e.payload.type;
        const rowAt = (pos: { x: number; y: number }) => { const dpr = window.devicePixelRatio || 1; return (document.elementFromPoint(pos.x / dpr, pos.y / dpr) as HTMLElement | null)?.closest?.(".chat[data-jid]") as HTMLElement | null; };
        const clearHot = () => document.querySelectorAll(".chat.droptarget").forEach((n) => n.classList.remove("droptarget"));
        if (t === "enter" || t === "over") {
          const row = rowAt(e.payload.position); clearHot();
          if (row) { row.classList.add("droptarget"); setDrag(false); } else setDrag(true);
        } else if (t === "leave") { setDrag(false); clearHot(); }
        else if (t === "drop") {
          setDrag(false);
          const row = rowAt(e.payload.position); clearHot();
          const key = e.payload.paths.join("|");
          if (w.__lastDrop && w.__lastDrop.k === key && Date.now() - w.__lastDrop.t < 3000) return;
          w.__lastDrop = { k: key, t: Date.now() };
          const target = row?.dataset.jid || dropChat.current;
          if (target !== dropChat.current) window.dispatchEvent(new CustomEvent("drop-to-chat", { detail: { chat: target, paths: e.payload.paths } }));
          else window.dispatchEvent(new CustomEvent("compose-media", { detail: { chat: target, paths: e.payload.paths } }));
        }
      });
      if (w.__dropToken !== token) u(); else w.__dropUn = u;
    });
    return () => { if (w.__dropToken === token) { w.__dropUn?.(); w.__dropUn = undefined; } };
  }, []);

  const msgMenu = (m: Msg): MenuItem[] => {
    const items: MenuItem[] = [
      { label: tx("Yanıtla"), icon: "reply", onClick: () => setReply(m) },
    ];
    if (m.kind === "image" && m.media_path) items.push({ label: tx("Resmi kopyala"), icon: "copy", onClick: () => copyImage(fileUrl(m.media_path)).catch(() => {}) });
    if (!m.deleted) items.push({ label: m.pinned ? tx("Sabitlemeyi kaldır") : tx("Mesajı sabitle"), icon: "pin", fill: !!m.pinned, onClick: () => api.pinMessage(m.chat, m.id, !m.pinned).then(onRefresh).catch(() => {}) });
    if (!m.deleted) items.push({ label: m.starred ? tx("Yıldızı kaldır") : tx("Yıldızla"), icon: "star", fill: !!m.starred, onClick: () => api.starMessage(m.chat, m.id, !m.starred).then(onRefresh).catch(() => {}) });
    if (m.from_me && m.kind === "text" && !m.deleted && Date.now() / 1000 - m.ts < 15 * 60) items.push({ label: tx("Düzenle"), icon: "newchat", onClick: () => setEditMsg(m) });
    if (!m.deleted) items.push({ label: tx("Hatırlat"), icon: "clock", sub: presets().map((p) => ({ label: p.label, onClick: () => { addRemind(m.chat, m.id, m.text || "(medya)", p.at); window.dispatchEvent(new CustomEvent("toast", { detail: tx("Hatırlatma kuruldu:") + p.label })); } })) });
    if (!m.deleted && m.has_media && ["image", "video", "audio", "ptt", "document", "sticker"].includes(m.kind)) {
      const doSave = async (place: string) => {
        try {
          const src = m.media_path || await api.download(m.chat, m.id);
          const ext = src.split(".").pop() || "bin";
          const fname = m.kind === "document" && m.text && !m.text.includes("\n") && /\.\w{1,6}$/.test(m.text.trim()) ? m.text.trim() : `AIWP-${m.id.slice(0, 8)}.${ext}`;
          const out = await api.saveMedia(src, place, fname);
          window.dispatchEvent(new CustomEvent("toast", { detail: tx("Kaydedildi: {0}", out.split(/[\\/]/).slice(-2).join("/")) }));
        } catch (er) { window.dispatchEvent(new CustomEvent("toast", { detail: tx("Kaydedilemedi:") + " " + String(er) })); }
      };
      const saveAs = async () => {
        try {
          const src = m.media_path || await api.download(m.chat, m.id);
          const ext = src.split(".").pop() || "bin";
          const dst = await saveDialog({ defaultPath: `AIWP-${m.id.slice(0, 8)}.${ext}` });
          if (dst) await api.copyFile(src, dst);
        } catch (er) { window.dispatchEvent(new CustomEvent("toast", { detail: String(er) })); }
      };
      items.push({ label: tx("Kaydet"), icon: "download", sub: [
        { label: tx("İndirilenler"), icon: "download", onClick: () => doSave("downloads") },
        { label: tx("Masaüstü"), icon: "download", onClick: () => doSave("desktop") },
        { label: tx("Belgeler"), icon: "download", onClick: () => doSave("documents") },
        { label: tx("Farklı kaydet…"), icon: "download", onClick: saveAs },
      ] });
    }
    if (!m.deleted && !m.from_me) items.push({ label: tx("Yapılacaklara ekle"), icon: "checklist", onClick: () => { const ok = addTodo({ chat: m.chat, msgId: m.id, text: (m.text || tx("Mesaja bak")).slice(0, 200), from: m.sender_name || "" }); window.dispatchEvent(new CustomEvent("toast", { detail: ok ? tx("Yapılacaklara eklendi") : tx("Zaten ekli") })); } });
    if (m.text) items.push({ label: tx("Kopyala"), icon: "copy", onClick: () => navigator.clipboard.writeText(m.text) });
    if (m.kind === "sticker" && m.media_path) items.push({ label: tx("Favorilere ekle"), icon: "star", onClick: () => api.favoriteSticker(m.media_path).then(() => window.dispatchEvent(new CustomEvent("toast", { detail: tx("Çıkartma favorilere eklendi") }))).catch(() => {}) });
    if (m.kind === "image" && m.media_path) items.push({ label: tx("AI ile incele"), icon: "sparkles", onClick: () => window.dispatchEvent(new CustomEvent("ai-image", { detail: { path: m.media_path, text: m.text } })) });
    if (!m.deleted) items.push({ label: tx("Seç"), icon: "check", onClick: () => setSel(new Set([m.id])) });
    if (!m.deleted) items.push({ label: tx("İlet"), icon: "forward", onClick: () => onForward([m]) });
    if (m.text) {
      items.push({ sep: true });
      items.push({ label: tx("AI ile açıkla"), icon: "sparkles", onClick: () => onAiAction("explain", m) });
      items.push({ label: tx("AI ile çevir"), icon: "globe", onClick: () => onAiAction("translate", m) });
    }
    items.push({ sep: true });
    items.push({ label: tx("Mesaj bilgisi"), icon: "info", onClick: () => onInfo(m) });
    items.push({ label: tx("Benim için sil"), icon: "trash", onClick: () => api.deleteLocal(m.chat, m.id).then(onRefresh) });
    if (!m.deleted && (m.from_me || m.chat.endsWith("@g.us"))) {
      items.push({ label: tx("Herkesten sil"), icon: "trash", danger: true, onClick: () => api.revoke(m.chat, m.id) });
    }
    return items;
  };

  let prevDay = "";
  let prev: Msg | null = null;
  return (
    <section className={"chatview" + (urgency >= 15 ? " urgent" : "")} style={urgency >= 15 ? ({ "--urg": `${Math.round(urgency * 0.78)}%` } as React.CSSProperties) : undefined}>
      <header data-tauri-drag-region>
        <Avatar name={title} id={chat.jid} size={42} />
        <div className="who clickable" data-tauri-drag-region onClick={onOpenInfo}>
          <div className="title">{title}</div>
          {chat.is_group && members.length > 0 && !isTyping ? <MemberLine names={members} /> : <div className={"sub" + (isTyping ? " typingnow" : "")}>{isTyping ? subtitle : subtitle}</div>}
        </div>
        <div className="actions">
          {!chat.is_group && chat.jid.endsWith("@s.whatsapp.net") || chat.jid.endsWith("@lid") ? <button className="icon" title={tx("Sesli ara")} onClick={() => window.dispatchEvent(new CustomEvent("call-start", { detail: { chat: chat.jid } }))}><Icon name="phone" size={20} /></button> : null}
          <button className={"icon" + (xl.on ? " on" : "")} title={tx("Çeviri modu: ortak dilde konuş")} onClick={() => setXlOpen((v) => !v)}><Icon name="globe" size={21} /></button>
          <button className="icon" title={tx("Bu sohbeti AI sohbetinde özetle")} onClick={() => onAiAction("summary")}><Icon name="sparkles" size={21} /></button>
          {xlOpen && (
            <div className="popover xlpop" onClick={(e) => e.stopPropagation()}>
              <div className="xl-head"><span className="xl-ico"><Icon name="globe" size={20} /></span><div><b>{tx("Çeviri modu")}</b><small>{tx("Ortak dilde konuş")}</small></div><button className="icon" onClick={() => setXlOpen(false)}><Icon name="x" size={16} /></button></div>
              <label className="xl-toggle"><span>{tx("Bu sohbette aç")}</span><input type="checkbox" checked={xl.on} onChange={(e) => updXl({ on: e.target.checked })} /><i /></label>
              <div className={"xl-body" + (xl.on ? "" : " off")}>
                <div className="xl-flow"><span>🇹🇷 {tx("Türkçe")}</span><Icon name="back" size={14} style={{ transform: "rotate(180deg)" }} /><select value={xl.lang} onChange={(e) => updXl({ lang: e.target.value })}>{LANGS.map((l) => <option key={l}>{l}</option>)}</select></div>
                <p>{tx("Karşı tarafın mesajlarının altında Türkçesi görünür. Sen Türkçe yazarsın; gönderirken seçtiğin dile çevrilir ve altına Türkçen eklenir.")}</p>
                <button className="xl-detect" onClick={autoDetect}><Icon name="sparkles" size={15} /> {tx("Karşı tarafın dilini algıla")}</button>
                {xlBusy && <small className="muted">{xlBusy}</small>}
              </div>
            </div>
          )}
          <button className="icon" title={tx("Menü")} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onChatMenu(chat, r.right - 240, r.bottom + 4); }}><Icon name="more" size={22} /></button>
        </div>
      </header>
      {sel && (
        <div className="selbar">
          <button className="icon" title={tx("İptal")} onClick={() => setSel(null)}><Icon name="x" size={20} /></button>
          <b>{tx("{0} seçildi", sel.size)}</b>
          <span className="sp" />
          <button className="pill" title={tx("Yıldızla")} onClick={async () => { const l = picked(); const on = !l.every((x) => x.starred); for (const x of l) await api.starMessage(x.chat, x.id, on).catch(() => {}); onRefresh(); setSel(null); }}><Icon name="star" size={16} /></button>
          <button className="pill" title={tx("Yapılacaklara ekle")} onClick={() => { const l = picked().filter((x) => !x.from_me); let n = 0; for (const x of l) if (addTodo({ chat: x.chat, msgId: x.id, text: (x.text || tx("Mesaja bak")).slice(0, 200), from: who(x).name })) n++; window.dispatchEvent(new CustomEvent("toast", { detail: n ? tx("{0} görev eklendi", n) : tx("Eklenecek yeni görev yok") })); setSel(null); }}><Icon name="checklist" size={16} /></button>
          <button className="pill" title={tx("Benim için sil")} onClick={async () => { const l = picked(); if (!l.length || !confirm(tx("{0} mesaj yalnızca bu bilgisayardan silinsin mi?", l.length))) return; for (const x of l) await api.deleteLocal(x.chat, x.id).catch(() => {}); onRefresh(); setSel(null); }}><Icon name="trash" size={16} /></button>
          <button className="pill" onClick={() => { const t = picked().filter((x) => x.text).map((x) => x.text).join("\n"); if (t) navigator.clipboard.writeText(t); setSel(null); }}><Icon name="copy" size={16} /> {tx("Kopyala")}</button>
          <button className="pill primary" onClick={() => { const l = picked(); if (l.length) onForward(l); setSel(null); }}><Icon name="forward" size={16} /> {tx("İlet")}</button>
        </div>
      )}
      {pins.length > 0 && (
        <div className="pinbar" onClick={() => window.dispatchEvent(new CustomEvent("goto-msg", { detail: { id: pins[Math.min(pinIdx, pins.length - 1)].id } }))}>
          <Icon name="pin" size={15} />
          <div className="pin-t">{pins.length > 1 && <small>{tx("Sabitlenen mesaj {0}/{1}", Math.min(pinIdx, pins.length - 1) + 1, pins.length)}</small>}<span>{pins[Math.min(pinIdx, pins.length - 1)].text || tx("Medya")}</span></div>
          {pins.length > 1 && <button className="icon" onClick={(e) => { e.stopPropagation(); setPinIdx((pinIdx + 1) % pins.length); }}><Icon name="down" size={16} /></button>}
          <button className="icon" title={tx("Sabitlemeyi kaldır")} onClick={(e) => { e.stopPropagation(); api.pinMessage(chat.jid, pins[Math.min(pinIdx, pins.length - 1)].id, false).then(onRefresh); }}><Icon name="x" size={15} /></button>
        </div>
      )}
      {urgency >= 15 && (
        <div className="urgbar"><Icon name="sparkles" size={16} /><b>Aciliyet {urgency}/100</b><span>{urgencyReason}</span><button onClick={onClearUrgency}>Temizle</button></div>
      )}
      <div className="msgwrap"><div className="messages" ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          const far = el.scrollHeight - el.scrollTop - el.clientHeight > 260;
          setAway((a) => (a === far ? a : far));
          if (stick.current) seenLast.current = messagesRef.current[messagesRef.current.length - 1]?.id || "";
          if (el.scrollTop < 160 && loaded) loadMore();
        }}>
        <div ref={inner} className="inner">
          {loaded && (hasMore || asking) && <div className="older">{asking ? tx("Telefondan eski mesajlar isteniyor…") : tx("Eski mesajlar yükleniyor…")}</div>}
          {messages.map((m) => {
            const day = fmtDay(m.ts);
            const sep = day !== prevDay;
            prevDay = day;
            const cont = !sep && !!prev && prev.from_me === m.from_me && prev.sender === m.sender && m.ts - prev.ts < 120 && prev.kind !== "sticker";
            prev = m;
            const w = who(m);
            return (
              <div key={m.id}>
                {sep && <div className="daysep"><span>{day}</span></div>}
                {divider && divider.chat === chat.jid && divider.id === m.id && <div className="unreaddiv"><span>{divider.n} {tx("okunmamış mesaj")}</span></div>}
                <Bubble selecting={!!sel} picked={!!sel?.has(m.id)} onPick={() => togglePick(m.id)} m={m} quoteName={quoteName(m)} fmt={fmt} showSender={chat.is_group} senderName={w.name} senderSub={w.sub} highlight={m.id === focusId} tr={(xl.on || m.kind === "ptt" || m.kind === "audio") ? ((t) => (t && t.trim().toLowerCase() !== m.text.trim().toLowerCase() ? t : undefined))(trs[chat.jid + "|" + m.id]) : undefined}
                  selfJid={me} selfName={meName} groupedWithPrev={cont} onMenu={(mm, x, y) => setMenu({ m: mm, x, y })} />
              </div>
            );
          })}
          {loaded && messages.length === 0 && <p className="empty">{tx("Bu sohbette henüz mesaj yok.")}</p>}
        </div>
      </div>
      {digest && !dgOpen && (
        <button className={"dgbadge" + (digest.about_me && !digest.loading ? " me" : "") + (digest.loading ? " loading" : "")} onClick={() => setDgOpen(true)} title={tx("AI önerisini aç")}>
          <Icon name="sparkles" size={15} /><span className="dgtxt">{digest.loading ? tx("AI inceleniyor…") : digest.err ? tx("AI özeti alınamadı") : digest.about_me ? tx("AI önerisi · seninle ilgili") : tx("AI önerisi")}</span>
        </button>
      )}
      {away && <button className="todown" title="En alta in" onClick={toBottom}><Icon name="down" size={22} />{below > 0 && <b>{below}</b>}</button>}
      </div>
      {digest && dgOpen && (
        <div className="digest slideup">
          <Icon name="sparkles" size={18} className="dg-ico" />
          <div className="dg-body">
            {digest.loading ? <span className="dg-load">{tx("Okunmamış mesajlar inceleniyor…")}</span> : digest.err ? <span className="dg-load">{tx("Özet çıkarılamadı:")} {digest.err.slice(0, 120)}</span> : (
              <>
                <div className="dg-top"><b>{tx("Okunmamışlar")}</b><span className={"dg-tag " + (digest.about_me ? "me" : "no")}>{digest.about_me ? "Seninle ilgili" : tx("Seninle ilgili değil")}</span></div>
                <p>{digest.summary}</p>
                {(digest.tasks || []).length > 0 && (
                  <div className="dg-tasks">
                    {(digest.tasks || []).map((t, i) => (
                      <div key={i} className="dg-task"><Icon name="checklist" size={15} /><span>{t.text}{t.from ? ` · ${t.from}` : ""}</span>
                        <button disabled={addedTasks.has(t.text)} onClick={() => { addTodo({ chat: chat.jid, msgId: t.msg, text: t.text, from: t.from }); setAddedTasks((s) => new Set(s).add(t.text)); }}>{addedTasks.has(t.text) ? tx("Eklendi ✓") : tx("Yapılacaklara ekle")}</button></div>
                    ))}
                  </div>
                )}
                {digest.replies.length > 0 && (
                  <div className="dg-replies">
                    {digest.replies.map((r, i) => (
                      <span key={i} className="dg-chip">
                        <button className="dg-send" title={tx("Gönder")} onClick={() => { api.sendText(chat.jid, r).then(onRefresh).catch(() => {}); onDigestClose(); }}>{r}</button>
                        <button className="dg-edit" title={tx("Düzenlemek için taslağa al")} onClick={() => { setDraft(r); onDigestClose(); }}><Icon name="send" size={12} /></button>
                      </span>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          <button className="icon" title={tx("Küçült")} onClick={() => setDgOpen(false)}><Icon name="down" size={18} /></button>
          <button className="icon" title={tx("Kapat")} onClick={() => { setDgOpen(false); onDigestClose(); }}><Icon name="x" size={17} /></button>
        </div>
      )}
      {drag && <div className="dropzone">{tx("Göndermek için bırak")}</div>}
      {chat.jid.endsWith("@newsletter") ? <div className="readonly">{tx("Bu bir kanal: yalnızca okunabilir")}</div> : <Composer chat={chat.jid} reply={reply} replyName={reply ? who(reply).name : ""} personaName={title} onCancelReply={() => setReply(null)} onSent={onRefresh}
        draft={draft} setDraft={setDraft} xl={xl} edit={editMsg} onCancelEdit={() => setEditMsg(null)} ap={ap} onAp={onAp} groupMembers={chat.is_group ? groupMembers : undefined} />}
      {menu && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={msgMenu(menu.m)}
          header={
            <div className="ctx-react">
              {QUICK.map((e) => <button key={e} onClick={() => { api.react(menu.m.chat, menu.m.id, e); setMenu(null); }}>{e}</button>)}
              <button className="plus" title={tx("Diğer emojiler")} onClick={() => { setReactPicker({ m: menu.m, x: menu.x, y: menu.y }); setMenu(null); }}><Icon name="plus" size={18} /></button>
            </div>
          } />
      )}
      {reactPicker && <ReactPicker x={reactPicker.x} y={reactPicker.y} onPick={(e) => { api.react(reactPicker.m.chat, reactPicker.m.id, e); setReactPicker(null); }} onClose={() => setReactPicker(null)} />}
    </section>
  );
}

function MemberLine({ names }: { names: string[] }) {
  const [hover, setHover] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const r = ref.current?.getBoundingClientRect();
  return (
    <div className="sub member-line" ref={ref} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {names.join(", ")}
      {hover && r && (
        <div className="member-pop" style={{ left: r.left, top: r.bottom + 6 }}>
          {names.map((n, i) => <div key={i}>{n}</div>)}
        </div>
      )}
    </div>
  );
}

function ReactPicker({ x, y, onPick, onClose }: { x: number; y: number; onPick: (e: string) => void; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const d = () => onClose();
    window.addEventListener("keydown", k);
    const t = setTimeout(() => window.addEventListener("mousedown", d), 0);
    return () => { window.removeEventListener("keydown", k); window.removeEventListener("mousedown", d); clearTimeout(t); };
  }, [onClose]);
  const left = Math.max(8, Math.min(x, window.innerWidth - 360)), top = Math.max(8, Math.min(y, window.innerHeight - 420));
  return <div className="popfloat" style={{ left, top }}><EmojiPicker onPick={onPick} onClose={onClose} /></div>;
}
