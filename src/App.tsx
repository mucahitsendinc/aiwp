import { notifyMessage } from "./notify";
import { UpdateBanner } from "./components/UpdateBanner";
import { CallOverlay } from "./components/CallOverlay";
import { playForChat, playReminder } from "./sounds";
import { openCount } from "./todos";
import { TodoPane } from "./components/TodoPane";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { api, chatTitle, fmtClock, formatPhone, on, phoneOf, type AiConfig, type Chat, type GroupInfo, type Label, type Msg, type Person, type Status, type StatusGroup } from "./api";
import { SearchCtx } from "./search";
import { UpdatesPane, StatusViewer, UpdatesHome } from "./components/Updates";
import { MediaViewer } from "./components/MediaViewer";
import { transcript, useAiRunner } from "./ai";
import { AiChat } from "./components/AiChat";
import { AP_DEFAULT, apSystem, loadAp, parseAp, saveAp, type Ap } from "./autopilot";
import { InfoPanel } from "./components/InfoPanel";
import { Login } from "./components/Login";
import { Sidebar } from "./components/Sidebar";
import { ChatView } from "./components/ChatView";
import { Settings } from "./components/Settings";
import { getXl } from "./xlate";
import { takeDue, type Remind, type Sched } from "./scheduler";
import { NewGroupModal } from "./components/NewGroupModal";
import { StarredModal } from "./components/StarredModal";
import { McpModal } from "./components/McpModal";
import { Menu, type MenuItem } from "./components/ContextMenu";
import { Avatar } from "./components/Avatar";
import { Icon, WatchIcon } from "./components/Icon";
import "./App.css";
import { tx } from "./i18n";

const PAGE = 60;
const HOUR = 3600_000;

export default function App() {
  const [status, setStatus] = useState<Status>({ state: "starting" });
  const [chats, setChats] = useState<Chat[]>([]);
  const [archivedCount, setArchivedCount] = useState(0);
  const [labels, setLabels] = useState<Label[]>([]);
  const [people, setPeople] = useState<Record<string, Person>>({});
  const [archivedMode, setArchivedMode] = useState(false);
  const [active, setActive] = useState("");
  const [focusId, setFocusId] = useState("");
  useEffect(() => {
    const f = (e: Event) => { const d = (e as CustomEvent).detail as { chat: string; paths: string[] }; setView("chats"); setArchivedMode(false); setActive(d.chat); setFocusId(""); setTimeout(() => window.dispatchEvent(new CustomEvent("compose-media", { detail: d })), 600); };
    window.addEventListener("drop-to-chat", f); return () => window.removeEventListener("drop-to-chat", f);
  }, []);
  useEffect(() => { const f = (e: Event) => { const id = (e as CustomEvent).detail.id as string; setFocusId(""); setTimeout(() => setFocusId(id), 0); }; window.addEventListener("goto-msg", f); return () => window.removeEventListener("goto-msg", f); }, []);
  const [searchTerm, setSearchTerm] = useState("");
  const [messages, setMessages] = useState<{ chat: string; list: Msg[] }>({ chat: "", list: [] });
  const [limit, setLimit] = useState(PAGE);
  const [me, setMe] = useState("");
  const [aiChat, setAiChat] = useState<{ n: number; text: string; images?: string[] } | null>(null);
  const [aiChatOpen, setAiChatOpen] = useState(false);
  // chat -> { kişi: durum } ; 7 sn içinde yenilenmezse silinir
  const [typing, setTyping] = useState<Record<string, Record<string, { s: string; t: number }>>>({});
  useEffect(() => {
    const un = on<{ chat: string; who: string; state: string }>("wa://typing", (p) => {
      setTyping((cur) => {
        const c = { ...(cur[p.chat] || {}) };
        if (p.state === "idle") delete c[p.who]; else c[p.who] = { s: p.state, t: Date.now() };
        return { ...cur, [p.chat]: c };
      });
    });
    const iv = setInterval(() => setTyping((cur) => {
      let ch = false; const n: typeof cur = {};
      for (const [k, v] of Object.entries(cur)) {
        const f = Object.fromEntries(Object.entries(v).filter(([, x]) => Date.now() - x.t < 7000));
        if (Object.keys(f).length !== Object.keys(v).length) ch = true;
        if (Object.keys(f).length) n[k] = f; else if (Object.keys(v).length) ch = true;
      }
      return ch ? n : cur;
    }), 2000);
    return () => { un.then((f) => f()); clearInterval(iv); };
  }, []);
  const typingText = (jid: string, short = false) => {
    const v = typing[jid]; if (!v) return "";
    const e = Object.entries(v); if (!e.length) return "";
    const rec = e.every(([, x]) => x.s === "recording");
    const verb = rec ? tx("ses kaydediyor…") : tx("yazıyor…");
    if (!jid.endsWith("@g.us")) return verb;
    const names = e.map(([w]) => { const n = (people[w]?.name || "").trim().split(" ")[0]; if (n) return n; const t0 = titleOf(w); return t0 && !/^Bilinmeyen/.test(t0) ? t0 : tx("Biri"); });
    if (short) return names.length === 1 ? `${names[0]} ${verb}` : tx("{0} kişi {1}", names.length, verb);
    return names.length === 1 ? `${names[0]} ${verb}` : names.length === 2 ? `${names[0]}, ${names[1]} ${verb}` : tx("{0} kişi {1}", names.length, verb);
  };
  useEffect(() => { if (active) api.subscribePresence(active).catch(() => {}); }, [active]);
  useEffect(() => { if (active) setAiChatOpen(false); }, [active]);
  const [aps, setApsState] = useState<Record<string, Ap>>(loadAp);
  const apRef = useRef(aps); apRef.current = aps;
  const apTimers = useRef(new Map<string, number>());
  const apSentAt = useRef(new Map<string, number>());
  const apFn = useRef<(jid: string) => void>(() => {});
  const setAp = (jid: string, p: Partial<Ap>) => {
    const next = { ...apRef.current, [jid]: { ...AP_DEFAULT, ...apRef.current[jid], ...p } };
    apRef.current = next; setApsState(next); saveAp(next);
  };
  const [cfg, setCfg] = useState<AiConfig>({ providers: [], active: "" });
  const [settings, setSettings] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const [starredOpen, setStarredOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [lightbox, setLightbox] = useState("");
  const draftsRef = useRef<Record<string, string>>({});
  const [, setDraftTick] = useState(0);
  const setDraftFor = (jid: string, s: string, silent?: boolean) => { draftsRef.current[jid] = s; if (!silent) setDraftTick((n) => n + 1); };
  const [chatMenu, setChatMenu] = useState<{ c: Chat; x: number; y: number } | null>(null);
  const [forwarding, setForwarding] = useState<Msg[] | null>(null);
  const [info, setInfo] = useState<{ title: string; lines: [string, string][] } | null>(null);
  const [toast, setToast] = useState("");
  const [infoOpen, setInfoOpen] = useState(false);
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1240px)").matches);
  useEffect(() => { const mq = window.matchMedia("(min-width: 1240px)"); const f = () => setWide(mq.matches); mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, []);
  useEffect(() => { if (!infoOpen || wide) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") { setInfoOpen(false); setInfoJid(""); } }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [infoOpen, wide]);
  const [groupInfo, setGroupInfo] = useState<{ jid: string; info: GroupInfo } | null>(null);
  const [picker, setPicker] = useState<{ title: string; onePerson: boolean; cb: (jid: string) => void } | null>(null);
  const activeRef = useRef(active);
  const limitRef = useRef(limit);
  const archRef = useRef(archivedMode);
  activeRef.current = active; limitRef.current = limit; archRef.current = archivedMode;
  const asked = useRef(new Set<string>());
  const chatsRef = useRef<Chat[]>([]);
  const titleRef = useRef<(j: string) => string>((j) => j);
  const [viewerId, setViewerId] = useState("");
  const peopleRef = useRef<Record<string, Person>>({});
  const flashRef = useRef<(t: string) => void>(() => {});
  const [view, setView] = useState<"chats" | "updates" | "todo">("chats");
  const [channelNames, setChannelNames] = useState<Record<string, string>>({});
  const [openUnread, setOpenUnread] = useState<{ chat: string; n: number }>({ chat: "", n: 0 });
  const [statusOpen, setStatusOpen] = useState<StatusGroup | null>(null);
  const [updKey, setUpdKey] = useState(0);
  const [infoJid, setInfoJid] = useState("");
  const [myStatus, setMyStatus] = useState<StatusGroup | null>(null);
  useEffect(() => {
    if (view !== "updates") return;
    const load = () => api.listStatuses().then((g) => setMyStatus(g.find((x) => phoneOf(x.sender) === phoneOf(meRef.current)) || null)).catch(() => {});
    load();
    const un = on("wa://status", load);
    return () => { un.then((f) => f()); };
  }, [view, updKey, me]);
  const [profileMenu, setProfileMenu] = useState<{ x: number; y: number } | null>(null);
  const [profile, setProfile] = useState(false);
  const [watch, setWatch] = useState(localStorage.getItem("aiwp.watch") === "1");
  const run = useAiRunner();
  const watchRef = useRef(watch); watchRef.current = watch;
  const cfgRef = useRef(cfg); cfgRef.current = cfg;
  const runRef = useRef(run); runRef.current = run;
  const evalTimers = useRef(new Map<string, number>());
  const evalChain = useRef<Promise<unknown>>(Promise.resolve());
  type Digest = { chat: string; loading: boolean; summary: string; about_me: boolean; replies: string[]; tasks?: { text: string; from: string; msg: string }[]; err?: string };
  const [todoN, setTodoN] = useState(openCount());
  useEffect(() => { const f = () => setTodoN(openCount()); window.addEventListener("todos-changed", f); return () => window.removeEventListener("todos-changed", f); }, []);
  const [digest, setDigest] = useState<Digest | null>(null);
  const digestRun = useRef(0);
  const digestTimer = useRef(0);
  const digestCache = useRef(new Map<string, { ts: number; d: Digest }>());
  const prepTimers = useRef(new Map<string, number>());
  const prepChain = useRef<Promise<unknown>>(Promise.resolve());
  const prepRef = useRef<(jid: string) => void>(() => {});
  const digestFn = useRef<(jid: string, n: number) => void>(() => {});

  chatsRef.current = chats;
  async function buildDigest(jid: string, n: number): Promise<Digest | null> {
    const list = (await api.messages(jid, undefined, 40)).filter((m) => !m.deleted);
    const incoming = list.filter((m) => !m.from_me);
    const fresh = incoming.slice(-Math.min(n, 30));
    if (!fresh.length) return null;
    const first = fresh[0];
    const line = (m: Msg) => `[${fmtClock(m.ts)}] ${m.from_me ? "Ben" : who(m).name}${m.mentions_me ? tx("(beni etiketledi/bana yanıt verdi)") : ""} {#${m.id}}: ${m.text || ({ image: "[fotoğraf]", video: "[video]", audio: "[ses]", ptt: "[sesli mesaj]", document: "[belge]", sticker: "[çıkartma]", poll: "[anket]" } as Record<string, string>)[m.kind] || ""}`;
    const old = list.filter((m) => m.ts < first.ts).slice(-15);
    const group = jid.endsWith("@g.us");
    const prompt = `Sohbet türü: ${group ? tx("grup") : tx("özel mesaj")} (${titleOf(jid)})\n\n[ESKİ MESAJLAR — bağlam]\n${old.map(line).join("\n") || tx("(yok)")}\n\n[OKUNMAMIŞ YENİ MESAJLAR]\n${list.filter((m) => m.ts >= first.ts).map(line).join("\n")}\n\n---\nSen kullanıcının ("Ben") asistanısın. Yalnızca okunmamış yeni mesajlar için JSON döndür:\n{"summary":"1-2 cümlelik Türkçe özet: ne konuşuluyor, kimler ne diyor; konu kullanıcıyla ilgili değilse bunu açıkça belirt (örn. 'Bir hata üzerine konuşuyorlar, seninle ilgili değil')","about_me":true|false (kullanıcıya soru/istek/etiket/görev var mı),"replies":["...","...","..."],"tasks":[{"text":"kullanıcının yapması gereken iş, kısa ve eylem odaklı (örn. 'Müşteri X'i ara')","from":"isteyen kişinin adı","msg":"ilgili mesajın {#...} içindeki kimliği"}]}\ntasks: yalnızca KULLANICIYA (Ben) yöneltilmiş net iş/istek/görev/söz varsa ('Mücahit şunu yap', 'şu müşteriyi ara', etiketli talep); yoksa boş dizi []. Başkalarının işlerini ekleme.\nreplies: kullanıcının gönderebileceği 3 farklı, kısa, doğal, kullanıcının dilinde ve sohbetin tonunda yanıt önerisi (biri kısa onay/kabul, biri soru/açıklama isteyen, biri ayrıntılı). Konu kullanıcıyla ilgili değilse yine de katılmak isterse kullanabileceği 3 kısa mesaj öner. Sadece JSON.`;
    const persona = group ? "" : await api.personaGet(jid).catch(() => "");
    const out = await runRef.current([{ role: "user", content: prompt }], { system: "Sadece geçerli JSON döndür, başka metin yazma." + (persona.trim() ? `\n\nBU KİŞİ HAKKINDA KULLANICININ NOTU (yanıt önerilerini bu nota ve Ben'in üslubuna göre yaz, nottaki kurallara uy):\n${persona.trim()}` : "") });
    const mm = out.match(/\{[\s\S]*\}/);
    if (!mm) throw new Error(tx("AI geçersiz yanıt verdi"));
    const j = JSON.parse(mm[0]) as { summary?: string; about_me?: boolean; replies?: string[]; tasks?: { text?: string; from?: string; msg?: string }[] };
    return { chat: jid, loading: false, summary: String(j.summary || ""), about_me: !!j.about_me, replies: (j.replies || []).map(String).filter(Boolean).slice(0, 3), tasks: (j.tasks || []).filter((t) => t && t.text).map((t) => ({ text: String(t.text), from: String(t.from || ""), msg: String(t.msg || "").replace(/[{}#]/g, "") })).slice(0, 5) };
  }

  /** Sohbete girince/yeni mesaj gelince: okunmamışların özeti, seninle ilgisi ve 3 yanıt önerisi. */
  async function makeDigest(jid: string, n: number, useCache = false) {
    if (!cfgRef.current.active || n <= 0) return;
    const run = ++digestRun.current;
    const c = chatsRef.current.find((x) => x.jid === jid);
    const hit = digestCache.current.get(jid);
    if (useCache && hit && (!c || hit.ts >= c.last_ts)) { setDigest(hit.d); return; }
    setDigest({ chat: jid, loading: true, summary: "", about_me: false, replies: [] });
    try {
      const d = await buildDigest(jid, n);
      if (digestRun.current !== run || activeRef.current !== jid) return;
      if (!d) { setDigest(null); return; }
      digestCache.current.set(jid, { ts: Math.floor(Date.now() / 1000), d });
      setDigest(d);
    } catch (e) {
      if (digestRun.current === run) setDigest({ chat: jid, loading: false, summary: "", about_me: false, replies: [], err: String(e) });
    }
  }

  /** Sohbete girmeden arka planda hazırla (önbelleğe). */
  function prepareDigest(jid: string) {
    if (!cfgRef.current.active) return;
    clearTimeout(prepTimers.current.get(jid));
    prepTimers.current.set(jid, window.setTimeout(() => {
      prepChain.current = prepChain.current.then(async () => {
        try {
          const n = Math.max(chatsRef.current.find((x) => x.jid === jid)?.unread ?? 0, 1);
          const d = await buildDigest(jid, n);
          if (d) digestCache.current.set(jid, { ts: Math.floor(Date.now() / 1000), d });
        } catch { /* sessiz */ }
      });
    }, 6000));
  }

  digestFn.current = makeDigest as unknown as (jid: string, n: number) => void;
  prepRef.current = prepareDigest;

  async function autopilotReply(jid: string) {
    const a = apRef.current[jid];
    if (!a?.on) return;
    if (Date.now() < a.pausedUntil) { setAp(jid, { status: "Sen yazdığın için beklemede" }); return; }
    if (!cfg.active) { setAp(jid, { on: false }); flash(tx("AI oyalama için önce bir yapay zekâ sağlayıcısı ekle")); return; }
    const now = Date.now();
    if (a.ts.filter((t) => now - t < 3600e3).length >= 6) { flash(tx("AI oyalama: saatlik mesaj sınırına ulaşıldı")); return; }
    const gap = 90e3 - (now - (a.ts[a.ts.length - 1] || 0));
    if (gap > 0) { apTimers.current.set(jid, window.setTimeout(() => apFn.current(jid), gap + 500)); return; }
    const name = titleOf(jid);
    const msgs = await api.messages(jid, undefined, 30);
    if (!msgs.length || msgs[msgs.length - 1].from_me) return;
    setAp(jid, { status: tx("AI cevap yazıyor…"), urgent: false });
    let out = "";
    try { out = await run([{ role: "user", content: `Sohbet (${name}):\n${transcript(msgs, () => name, 30)}` }], { system: apSystem(name, a.note, await api.personaGet(jid).catch(() => ""), getXl(jid).on ? getXl(jid).lang : "") }); } catch (e) { setAp(jid, { status: tx("AI hatası:") + String(e).slice(0, 100) }); flash(tx("AI oyalama hatası:") + String(e).slice(0, 120)); return; }
    const r = parseAp(out);
    if (!r) { setAp(jid, { status: tx("AI cevabı anlaşılamadı") }); return; }
    const cur = apRef.current[jid];
    if (!cur?.on) return;
    setAp(jid, { summary: r.summary, urgent: r.urgent });
    if (r.needs_user && !r.reply) { setAp(jid, { status: "Devralman gerekiyor", urgent: true }); flash(tx("{0}: AI olup olmadığını soruyor, sen devral", name)); return; }
    if (r.urgent) { setAp(jid, { status: "" }); flash(`${name}: acil olabilir, AI cevap vermedi`); return; }
    if (!r.reply) { setAp(jid, { status: "Cevap gerektirmedi" }); return; }
    const fresh = await api.messages(jid, undefined, 3);
    if (!fresh.length || fresh[fresh.length - 1].from_me || Date.now() < (apRef.current[jid]?.pausedUntil || 0)) { setAp(jid, { status: "" }); return; }
    apSentAt.current.set(jid, Date.now());
    try { await api.sendText(jid, getXl(jid).on && r.reply_tr ? r.reply + "\n\n🇹🇷 " + r.reply_tr : r.reply); setAp(jid, { status: "", count: cur.count + 1, ts: [...cur.ts.filter((t) => Date.now() - t < 3600e3), Date.now()], last: r.reply }); } catch (e) { flash(String(e)); }
  }
  apFn.current = autopilotReply;

  async function evaluateUrgency(jid: string) {
    const cfg = cfgRef.current;
    if (!cfg.active) return;
    evalChain.current = evalChain.current.then(async () => {
      try {
        const list = await api.messages(jid, undefined, 30);
        if (!list.length) return;
        const c = chatsRef.current.find((x) => x.jid === jid);
        const group = jid.endsWith("@g.us");
        // Kullanıcı bu sohbete bakıyorsa zaten görüyor: alarm yok.
        if (jid === activeRef.current && document.hasFocus()) { if (c && c.urgency) await api.setUrgency(jid, 0, ""); return; }
        // Yalnızca OKUNMAMIŞ gelen mesajlar puanlanır; öncesi sadece bağlamdır (kullanıcı onları görmüş).
        const nUnread = Math.max(c?.unread ?? 0, 0);
        const incoming = list.filter((m) => !m.from_me && !m.deleted);
        const fresh = nUnread > 0 ? incoming.slice(-nUnread) : [];
        if (!fresh.length) { if (c && c.urgency) await api.setUrgency(jid, 0, ""); return; }
        const firstFresh = fresh[0];
        const old = list.filter((m) => m.ts < firstFresh.ts || (m.ts === firstFresh.ts && m.id !== firstFresh.id && !fresh.includes(m)));
        const name = (m: Msg) => m.sender_name || tx("Karşı taraf");
        const prompt = `Sohbet türü: ${group ? tx("grup") : tx("özel mesaj")}${c ? ` (${c.name || ""})` : ""}\n\n[ESKİ MESAJLAR — kullanıcı bunları zaten okudu, yalnızca bağlam]\n${transcript(old, name, 20) || tx("(yok)")}\n\n[YENİ OKUNMAMIŞ MESAJLAR — puanlanacak olan bunlar]\n${transcript(list.filter((m) => fresh.includes(m) || (m.from_me && m.ts >= firstFresh.ts)), name, 30)}\n\n---\nSen kullanıcının ("Ben") mesaj önceliklendirme asistanısın. Kullanıcının bu sohbette şu an ne kadar ACİL ilgilenmesi gerektiğini 0-100 puanla. KURAL: Puan YALNIZCA yeni okunmamış mesajların içeriğine göre verilir; eski mesajlarda acil bir şey olsa bile kullanıcı onu görmüştür, yeni mesaj sadece bir selam/isim çağırma ("müco", "naber", "merhaba") ise puan 0-10 olmalıdır. Eski mesajlar yalnızca yeni mesajın neyi kastettiğini anlamak içindir. 0-15: acil değil (selamlaşma, bilgi, sohbet). 16-40: cevap bekleyen sıradan konu. 41-70: önemli / zaman hassas. 71-100: çok acil (arıza, para, müşteri şikâyeti, sağlık/güvenlik, 'acil' vurgusu). Kullanıcı sonradan cevap verdiyse puanı düşür. Yalnızca JSON döndür: {"score":sayı,"reason":"en çok 12 kelimelik Türkçe gerekçe"}`;
        const out = await runRef.current([{ role: "user", content: prompt }], { system: "Sadece geçerli JSON döndür, başka metin yazma." });
        const m = out.match(/\{[\s\S]*\}/);
        if (!m) return;
        const j = JSON.parse(m[0]) as { score?: number; reason?: string };
        // Yanıt beklenirken kullanıcı sohbeti açıp okuduysa eski sonucu yazma.
        const now = chatsRef.current.find((x) => x.jid === jid);
        if ((jid === activeRef.current && document.hasFocus()) || !now || now.unread === 0) return;
        if (typeof j.score === "number") await api.setUrgency(jid, Math.round(j.score), String(j.reason || ""));
      } catch { /* AI yoksa sessizce geç */ }
    });
  }
  const toggleWatch = () => {
    const v = !watch;
    if (!v) { digestRun.current++; setDigest(null); }
    if (v && !cfg.active) { flash(tx("Önce Ayarlar'dan bir yapay zekâ sağlayıcısı ekle")); setSettings(true); return; }
    setWatch(v); localStorage.setItem("aiwp.watch", v ? "1" : "0");
    flash(v ? tx("Mesaj izleme açık: gelen mesajlar AI ile aciliyet için değerlendirilecek") : tx("Mesaj izleme kapatıldı"));
  };
  flashRef.current = (t: string) => flash(t);
  useEffect(() => {
    const tick = async () => {
      for (const s of takeDue<Sched>("sched")) {
        try { await api.sendText(s.chat, s.text); flashRef.current(tx("Zamanlanmış mesaj gönderildi")); } catch (e) { flashRef.current(tx("Zamanlanmış mesaj gönderilemedi:") + e); }
      }
      for (const r of takeDue<Remind>("remind")) {
        playReminder();
        flashRef.current(tx("⏰ Hatırlatma:") + r.text.slice(0, 80));
        try { new Notification(tx("Hatırlatma"), { body: r.text.slice(0, 120) }); } catch { /* izin yok */ }
        window.dispatchEvent(new CustomEvent("remind-due", { detail: r }));
      }
    };
    const t = setInterval(tick, 15000); tick();
    return () => clearInterval(t);
  }, []);
  const flash = (t: string) => { setToast(t); setTimeout(() => setToast(""), 3500); };

  const archCountAt = useRef(0);
  const refreshChats = useCallback(() => {
    api.chats("", archRef.current).then(setChats);
    if (Date.now() - archCountAt.current > 4000) { archCountAt.current = Date.now(); api.chats("", true).then((a) => setArchivedCount(a.length)); }
    api.labels().then(setLabels);
  }, []);
  // Aynı anda gelen birçok olay (message + chat-updated + receipt...) tek sorguya birleştirilir.
  const rmState = useRef({ t: 0, busy: false, again: false });
  const refreshMessages = useCallback(() => {
    const s = rmState.current;
    const run = () => {
      const a = activeRef.current; if (!a) return;
      if (s.busy) { s.again = true; return; }
      s.busy = true;
      api.messages(a, undefined, limitRef.current).then((list) => activeRef.current === a && setMessages({ chat: a, list })).finally(() => { s.busy = false; if (s.again) { s.again = false; run(); } });
    };
    clearTimeout(s.t); s.t = window.setTimeout(run, 60);
  }, []);

  useEffect(() => {
    api.status().then(setStatus);
    api.aiConfig().then(setCfg);
    let t: number | undefined;
    const debounced = () => { clearTimeout(t); t = window.setTimeout(refreshChats, 150); };
    const subs = [
      on<Status>("wa://status", (s) => { if (!s || !s.state) return; setStatus(s); if (s.state === "connected") { api.me().then(setMe); debounced(); } }),
      on("wa://chats-changed", () => { debounced(); refreshMessages(); }),
      on("wa://labels", () => api.labels().then(setLabels)),
      on("wa://history", () => { setLimit((l) => (l >= 1000 ? l : l + PAGE)); setTimeout(refreshMessages, 50); }),
      on<{ chat: string }>("wa://chat-updated", (p) => { debounced(); if (p.chat === activeRef.current) { refreshMessages(); if (document.hasFocus()) api.markRead(p.chat); } }),
      on<Msg>("wa://message", (m) => {
        if (m.chat === activeRef.current) refreshMessages();
        if (!m.from_me && Date.now() / 1000 - m.ts < 90 && !m.chat.startsWith("status@") && !m.chat.endsWith("@newsletter")) {
          const cc = chatsRef.current.find((x) => x.jid === m.chat);
          const muted = !!cc && (cc.muted_until > Date.now() / 1000 || cc.muted_until === -1);
          if (!document.hasFocus() && !muted) notifyMessage(titleRef.current(m.chat), (m.chat.endsWith("@g.us") && m.sender_name ? m.sender_name + ": " : "") + (m.text || (m.kind !== "text" ? tx("Medya") : "")));
          if (!(m.chat === activeRef.current && document.hasFocus())) playForChat(m.chat, m.chat.endsWith("@g.us"), !!cc && cc.muted_until > Date.now() / 1000 || (!!cc && cc.muted_until === -1));
        }
        const apc = apRef.current[m.chat];
        if (apc?.on && !m.chat.endsWith("@g.us") && !m.chat.includes("@newsletter") && !m.chat.startsWith("status@")) {
          if (m.from_me) { if (Date.now() - (apSentAt.current.get(m.chat) || 0) > 20000) setAp(m.chat, { pausedUntil: Date.now() + 10 * 60000 }); }
          else { clearTimeout(apTimers.current.get(m.chat)); apTimers.current.set(m.chat, window.setTimeout(() => apFn.current(m.chat), 12000)); }
        }
        // Ben bu sohbete yazdıysam okunmamış özeti/önerileri artık gereksiz
        if (m.from_me) digestCache.current.delete(m.chat);
        if (m.from_me && m.chat === activeRef.current) { clearTimeout(digestTimer.current); digestRun.current++; setDigest(null); }
        if (watchRef.current && !apRef.current[m.chat]?.on && !m.from_me && m.chat === activeRef.current && !m.chat.endsWith("@newsletter")) {
          clearTimeout(digestTimer.current);
          digestTimer.current = window.setTimeout(async () => {
            const l = await api.messages(m.chat, undefined, 40);
            let k = 0; for (let i = l.length - 1; i >= 0 && !l[i].from_me; i--) if (!l[i].deleted) k++;
            if (k > 0 && activeRef.current === m.chat) digestFn.current(m.chat, k);
          }, 4000);
        }
        if (watchRef.current && !apRef.current[m.chat]?.on && !m.from_me && m.chat !== activeRef.current && !m.chat.startsWith("status@") && !m.chat.endsWith("@newsletter")) prepRef.current(m.chat);
        if (!watchRef.current || m.chat.startsWith("status@") || apRef.current[m.chat]?.on) return;
        const c = chatsRef.current.find((x) => x.jid === m.chat);
        const group = m.chat.endsWith("@g.us");
        // Özel mesajlar her zaman; grupta yalnız beni etiketleyen/yanıtlayan mesajlar. Benim cevabım mevcut aciliyeti yeniden değerlendirir.
        const eligible = m.from_me ? !!c && c.urgency > 0 : group ? m.mentions_me : true;
        if (!eligible) return;
        clearTimeout(evalTimers.current.get(m.chat));
        evalTimers.current.set(m.chat, window.setTimeout(() => evaluateUrgency(m.chat), 3500));
      }),
      on<{ chat: string }>("wa://message-updated", (p) => { if (p.chat === activeRef.current) refreshMessages(); }),
      on<{ chat: string }>("wa://receipt", (p) => { if (p.chat === activeRef.current) refreshMessages(); }),
    ];
    const lb = (e: Event) => setLightbox((e as CustomEvent).detail);
    window.addEventListener("lightbox", lb);
    const om = (e: Event) => {
      const n = (e as CustomEvent).detail.digits as string;
      const p = peopleRef.current[n + "@lid"];
      const jid = p?.phone ? p.phone + "@s.whatsapp.net" : peopleRef.current[n + "@s.whatsapp.net"] || n.length <= 13 ? n + "@s.whatsapp.net" : n + "@lid";
      setView("chats"); setArchivedMode(false); setActive(jid); setFocusId("");
    };
    const tt = (e: Event) => flashRef.current((e as CustomEvent).detail as string);
    window.addEventListener("toast", tt);
    window.addEventListener("open-mention", om);
    const op = (e: Event) => {
      const j = (e as CustomEvent).detail.jid as string;
      const p = peopleRef.current[j];
      setInfoJid(p?.phone ? p.phone + "@s.whatsapp.net" : j); setInfoOpen(true);
    };
    window.addEventListener("open-profile", op);
    const vw = (e: Event) => setViewerId((e as CustomEvent).detail.id);
    window.addEventListener("viewer", vw);
    // Yerel tarayıcı menüsü (Reload / Inspect) yerine kendi menülerimiz var.
    const noMenu = (e: MouseEvent) => { const el = e.target as HTMLElement; if (!el.closest("input, textarea")) e.preventDefault(); };
    window.addEventListener("contextmenu", noMenu);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      setLightbox((l) => (l ? "" : l));
      // Açık modal varsa en üsttekini kapat (arka plana tıklamakla aynı)
      const modals = document.querySelectorAll<HTMLElement>(".modal");
      if (modals.length) modals[modals.length - 1].click();
    };
    window.addEventListener("keydown", esc);
    return () => { subs.forEach((s) => s.then((f) => f())); window.removeEventListener("lightbox", lb); window.removeEventListener("viewer", vw); window.removeEventListener("open-mention", om); window.removeEventListener("toast", tt); window.removeEventListener("open-profile", op); window.removeEventListener("contextmenu", noMenu); window.removeEventListener("keydown", esc); };
  }, []);

  useEffect(() => { refreshChats(); }, [archivedMode, status.state]);
  useEffect(() => { api.me().then(setMe); api.myLid().then((l) => { meLidRef.current = l; setMeLid(l); }); }, [status.state]);

  // LID adreslerinin telefon numarasını çöz
  useEffect(() => {
    if (status.state !== "connected") return;
    const unknown = chats.filter((c) => c.jid.endsWith("@lid") && !c.phone).map((c) => c.jid);
    if (unknown.length && unknown.some((j) => !asked.current.has(j))) {
      unknown.forEach((j) => asked.current.add(j));
      api.resolveUnknownLids().then(refreshChats).catch(() => {});
    }
  }, [chats, status.state]);

  // Sohbet değişince
  useEffect(() => {
    setMessages({ chat: active, list: [] });
    if (!active) return;
    setLimit(PAGE);
    api.messages(active, undefined, PAGE).then((list) => activeRef.current === active && setMessages({ chat: active, list }));
    const unreadNow = chatsRef.current.find((c) => c.jid === active)?.unread ?? 0;
    setOpenUnread({ chat: active, n: unreadNow });
    setInfoJid("");
    digestRun.current++; setDigest(null);
    if (watchRef.current && unreadNow > 0 && !apRef.current[active]?.on && !active.endsWith("@newsletter")) (digestFn.current as unknown as (j: string, n: number, c?: boolean) => void)(active, unreadNow, true);
    api.markRead(active).then(refreshChats);
  }, [active]);
  useEffect(() => { if (active && limit > PAGE) refreshMessages(); }, [limit]);

  // Grup üyeleri (alt başlık ve bilgi paneli için)
  const loadGroup = useCallback(() => {
    const a = activeRef.current;
    if (a.endsWith("@g.us")) api.groupInfo(a).then((info) => activeRef.current === a && setGroupInfo({ jid: a, info })).catch(() => {});
  }, []);
  useEffect(() => { setGroupInfo(null); loadGroup(); }, [active, status.state]);

  // Kısayollar: Cmd/Ctrl + 1..9 sohbete geçer
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !/^[1-9]$/.test(e.key)) return;
      const list = chatsRef.current;
      const c = list[Number(e.key) - 1];
      if (c) { e.preventDefault(); setActive(c.jid); setFocusId(""); }
    };
    window.addEventListener("keydown", k);
    const pc = (e: Event) => {
      const chat = (e as CustomEvent).detail.chat as string;
      setPicker({ title: tx("Kişi gönder"), onePerson: true, cb: (jid) => {
        const c = chatsRef.current.find((x) => x.jid === jid);
        const phone = c ? (c.phone || phoneOf(c.jid)) : phoneOf(jid);
        api.sendContact(chat, c ? chatTitle(c) : formatPhone(phone), phone).then(() => { refreshMessages(); refreshChats(); }).catch((er) => flash(String(er)));
      } });
    };
    window.addEventListener("pick-contact", pc);
    return () => { window.removeEventListener("keydown", k); window.removeEventListener("pick-contact", pc); };
  }, []);

  // Mesaj gönderenlerinin adı/numarası (grup üyeleri dahil)
  useEffect(() => {
    const want = new Set<string>();
    for (const m of messages.list) {
      if (!m.from_me) want.add(m.sender);
      if (m.quoted_sender) want.add(m.quoted_sender);
      for (const t of [m.text, m.quoted_text]) for (const x of t.matchAll(/@(\d{8,16})/g)) want.add(x[1] + "@lid");
    }
    const need = Array.from(want).filter((j) => !people[j]).slice(0, 120);
    if (!need.length) return;
    api.resolvePeople(need).then((r) => setPeople((p) => ({ ...p, ...Object.fromEntries(need.map((j) => [j, r[j] || { name: "", phone: phoneOf(j).length <= 15 && j.endsWith("@s.whatsapp.net") ? phoneOf(j) : "", saved: false }])), ...r })));
  }, [messages.list]);

  const chat = useMemo(() => chats.find((c) => c.jid === active) || (active ? ({ jid: active, name: "", is_group: active.endsWith("@g.us"), last_ts: 0, last_preview: "", unread: 0, pinned: false, archived: false, muted_until: 0, phone: "", favorite: false, labels: "", urgency: 0, urgency_reason: "", last_from: "", last_me: false, last_status: 0 } as Chat) : null), [chats, active]);
  const byJid = useMemo(() => new Map(chats.map((c) => [c.jid, c])), [chats]);
  const titleOf = useCallback((jid: string) => { const c = byJid.get(jid); return c ? chatTitle(c) : chatTitle({ jid, name: "", phone: people[jid]?.phone }); }, [byJid, people]);
  titleRef.current = titleOf;
  const who = useCallback((m: Msg) => {
    if (m.from_me) return { name: "Sen", sub: "" };
    const p = people[m.sender];
    if (p?.saved && p.name) return { name: p.name, sub: "" };
    const ph = p?.phone || (m.sender.endsWith("@s.whatsapp.net") ? phoneOf(m.sender) : "");
    const push = m.sender_name || p?.name || "";
    if (ph) return { name: formatPhone(ph), sub: push ? "~" + push : "" };
    return { name: push || "Bilinmeyen numara", sub: "" };
  }, [people]);

  const nameForJid = useCallback((jid: string) => {
    const p = people[jid];
    if (p?.saved && p.name) return p.name;
    const ph = p?.phone || (jid.endsWith("@s.whatsapp.net") ? phoneOf(jid) : "");
    if (ph) return formatPhone(ph);
    return p?.name || "";
  }, [people]);
  const meRef = useRef(""); meRef.current = me; peopleRef.current = people;
  const meLidRef = useRef("");
  const [meLid, setMeLid] = useState("");
  const fmt = useCallback((t: string, rich?: boolean) => t.replace(/@(\d{8,16})/g, (_, n) => {
    const mine = n === phoneOf(meRef.current) || (!!meLid && n === meLid) || (!!groupInfo && groupInfo.info.members.some((x) => x.user === n && x.phone === phoneOf(meRef.current)));
    if (mine) return rich ? `\uE000${n}\uE001@Siz\uE002` : "@Siz";
    const nm = nameForJid(n + "@lid") || nameForJid(n + "@s.whatsapp.net");
    const label = "@" + (nm || "+" + n);
    return rich ? `\uE000${n}\uE001${label}\uE002` : (nm ? label : tx("@kişi"));
  }), [nameForJid, groupInfo, meLid]);
  const quoteName = useCallback((m: Msg) => {
    if (!m.quoted_sender) return "";
    if (phoneOf(m.quoted_sender) === me.split(":")[0].split("@")[0]) return "Sen";
    return nameForJid(m.quoted_sender) || "";
  }, [nameForJid, me]);
  const memberNames = useMemo(() => {
    if (!groupInfo || groupInfo.jid !== active) return [];
    const myUser = me.split(":")[0].split("@")[0];
    const names = groupInfo.info.members.filter((m) => m.user !== myUser && m.phone !== myUser).map((m) => (m.name && m.saved ? m.name : m.phone ? formatPhone(m.phone) : m.name || "Bilinmeyen")).sort((a, b) => a.localeCompare(b, "tr"));
    return [...names, "Sen"];
  }, [groupInfo, active, me]);

  if (status.state !== "connected" && chats.length === 0) return <Login status={status} />;

  const totalUnread = chats.reduce((a, c) => a + (c.muted_until ? 0 : c.unread), 0);
  document.title = totalUnread ? `(${totalUnread}) AIWP` : "AIWP";

  const aiAction = (action: string, msg?: Msg) => {
    if (!chat) return;
    const t = titleOf(chat.jid);
    const q: Record<string, string> = {
      summary: tx("\"{0}\" sohbetini özetle: ana konular, kararlar, açık kalan sorular.", t),
      todo: tx("\"{0}\" sohbetinde benim yapmam gereken işleri ve verdiğim sözleri çıkar.", t),
      tone: tx("\"{0}\" sohbetinde karşı tarafın son mesajlardaki niyeti ne, nasıl yaklaşmalıyım?", t),
      explain: tx("\"{0}\" sohbetindeki şu mesajı bağlamıyla açıkla: \"{1}\"", t, msg?.text || ""),
      translate: tx("Şu mesajı Türkçeye çevir (zaten Türkçeyse İngilizceye): \"{0}\"", msg?.text || ""),
    };
    if (!q[action]) return;
    setAiChatOpen(true); setAiChat({ n: Date.now(), text: q[action] });
  };
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent).detail as { path: string; text: string }; setAiChatOpen(true); setView("chats"); setAiChat({ n: Date.now(), text: tx("Bu resmi incele ve ne olduğunu anlat.") + (d.text ? "\nResmin altındaki yazı: " + d.text : ""), images: [d.path] }); };
    window.addEventListener("ai-image", h); return () => window.removeEventListener("ai-image", h);
  }, []);
  const done = (p: Promise<unknown>) => p.then(refreshChats).catch((e) => flash(String(e)));

  const openChatMenu = (c: Chat, x: number, y: number) => setChatMenu({ c, x, y });
  const infoActions = (c: Chat) => {
    const title = titleOf(c.jid);
    const acts: { label: string; icon: "upload" | "xcircle" | "ban" | "logout" | "trash"; danger?: boolean; onClick: () => void }[] = [
      { label: tx("Sohbeti dışa aktar"), icon: "upload", onClick: async () => {
        const path = await save({ defaultPath: `${title.replace(/[^\p{L}\p{N} _-]/gu, "")}.txt`, filters: [{ name: "Metin", extensions: ["txt"] }] });
        if (path) api.exportChat(c.jid, path, title).then((n) => flash(tx("{0} mesaj dışa aktarıldı", n))).catch((e) => flash(String(e)));
      } },
      { label: tx("Sohbeti temizle"), icon: "xcircle", danger: true, onClick: async () => { if (await ask(tx("Bu sohbetteki tüm mesajlar temizlensin mi?"), { title: tx("Sohbeti temizle"), kind: "warning", okLabel: "Temizle", cancelLabel: tx("Vazgeç") })) { await api.clearChat(c.jid); refreshMessages(); refreshChats(); } } },
    ];
    if (c.is_group) acts.push({ label: tx("Gruptan çık"), icon: "logout", danger: true, onClick: async () => { if (await ask(tx("{0} grubundan çıkılsın mı?", title), { title: tx("Gruptan çık"), kind: "warning", okLabel: tx("Çık"), cancelLabel: tx("Vazgeç") })) api.groupLeave(c.jid).then(() => { flash(tx("Gruptan çıkıldı")); refreshChats(); }).catch((e) => flash(String(e))); } });
    else acts.push({ label: tx("{0} kişisini engelle", title), icon: "ban", danger: true, onClick: async () => { if (await ask(`${title} engellensin mi?`, { title: "Engelle", kind: "warning", okLabel: "Engelle", cancelLabel: tx("Vazgeç") })) done(api.block(c.jid, true)); } });
    acts.push({ label: tx("Sohbeti sil"), icon: "trash", danger: true, onClick: async () => { if (await ask(tx("Sohbet silinsin mi?"), { title: tx("Sohbeti sil"), kind: "warning", okLabel: tx("Sil"), cancelLabel: tx("Vazgeç") })) { if (active === c.jid) setActive(""); setInfoOpen(false); await api.deleteChat(c.jid); refreshChats(); } } });
    return acts;
  };
  const chatMenuItems = (c: Chat): MenuItem[] => {
    const title = titleOf(c.jid);
    const muted = c.muted_until !== 0;
    const m = (h: number) => () => done(api.mute(c.jid, Date.now() + h * HOUR));
    const items: MenuItem[] = [];
    if (active === c.jid) items.push({ label: tx("Sohbeti kapat"), icon: "x", onClick: () => setActive("") });
    items.push(
      c.unread > 0 ? { label: tx("Okundu olarak işaretle"), icon: "check", onClick: () => done(api.markRead(c.jid)) } : { label: tx("Okunmadı olarak işaretle"), icon: "mail", onClick: () => done(api.markUnread(c.jid)) },
      { label: c.favorite ? tx("Favorilerden çıkar") : tx("Favorilere ekle"), icon: "star", fill: !!c.favorite, onClick: () => done(api.setFavorite(c.jid, !c.favorite)) },
      { label: c.archived ? tx("Arşivden çıkar") : tx("Arşivle"), icon: "archive", onClick: () => done(api.archive(c.jid, !c.archived)) },
      { label: c.pinned ? tx("Sabitlemeyi kaldır") : tx("Sabitle"), icon: "pin", onClick: () => done(api.pin(c.jid, !c.pinned)) },
      muted
        ? { label: tx("Sesi aç"), icon: "bellOff", onClick: () => done(api.mute(c.jid, 0)) }
        : { label: tx("Sessize al"), icon: "bellOff", sub: [
            { label: "8 saat", onClick: m(8) }, { label: "1 hafta", onClick: m(24 * 7) }, { label: tx("Her zaman"), onClick: () => done(api.mute(c.jid, -1)) },
          ] },
    );
    if (!c.is_group) items.push({ label: tx("{0} kişisini engelle", title), icon: "ban", danger: true, onClick: async () => { if (await ask(`${title} engellensin mi?`, { title: "Engelle", kind: "warning", okLabel: "Engelle", cancelLabel: tx("Vazgeç") })) done(api.block(c.jid, true)); } });
    items.push(
      { sep: true },
      { label: c.is_group ? tx("Grup bilgisi") : tx("Kişi bilgisi"), icon: "info", onClick: () => { setActive(c.jid); setInfoOpen(true); } },
      { label: tx("Sohbeti dışa aktar"), icon: "upload", onClick: async () => {
        const path = await save({ defaultPath: `${title.replace(/[^\p{L}\p{N} _-]/gu, "")}.txt`, filters: [{ name: "Metin", extensions: ["txt"] }] });
        if (path) api.exportChat(c.jid, path, title).then((n) => flash(tx("{0} mesaj dışa aktarıldı", n))).catch((e) => flash(String(e)));
      } },
      { label: tx("Sohbeti temizle"), icon: "xcircle", onClick: async () => { if (await ask(tx("Bu sohbetteki tüm mesajlar temizlensin mi?"), { title: tx("Sohbeti temizle"), kind: "warning", okLabel: "Temizle", cancelLabel: tx("Vazgeç") })) { await api.clearChat(c.jid); refreshMessages(); refreshChats(); } } },
      { label: tx("Sohbeti sil"), icon: "trash", danger: true, onClick: async () => { if (await ask(tx("Sohbet silinsin mi?"), { title: tx("Sohbeti sil"), kind: "warning", okLabel: tx("Sil"), cancelLabel: tx("Vazgeç") })) { if (active === c.jid) setActive(""); await api.deleteChat(c.jid); refreshChats(); } } },
    );
    return items;
  };

  const shown = messages.chat === active ? messages.list : [];
  const meName = "Sen";
  const subtitle = chat ? (chat.is_group ? tx("Grup") : (() => { const t = titleOf(chat.jid); const ph = formatPhone(chat.phone || (chat.jid.endsWith("@s.whatsapp.net") ? phoneOf(chat.jid) : "")); return ph && ph !== t ? ph : ""; })()) : "";

  return (
    <SearchCtx.Provider value={searchTerm}>
    <div className={"app" + (infoOpen && chat && !aiChatOpen && wide ? " with-ai" : "")}>
      <nav className="rail" data-tauri-drag-region>
        <button className={"railbtn" + (!archivedMode && view === "chats" ? " on" : "")} title={tx("Sohbetler")} onClick={() => { setView("chats"); setArchivedMode(false); if (activeRef.current.endsWith("@newsletter")) setActive(""); }}>
          <Icon name="chat" size={23} />{totalUnread > 0 && <b>{totalUnread > 99 ? "99+" : totalUnread}</b>}
        </button>
        <button className={"railbtn" + (view === "updates" ? " on" : "")} title={tx("Güncellemeler")} onClick={() => { setView("updates"); setUpdKey((k) => k + 1); }}><Icon name="updates" size={23} /></button>
        <button className={"railbtn" + (view === "todo" ? " on" : "")} title={tx("Yapılacaklar")} onClick={() => setView("todo")}><Icon name="checklist" size={23} />{todoN > 0 && <b className="todob">{todoN > 99 ? "99+" : todoN}</b>}</button>
        <button className={"railbtn" + (archivedMode && view === "chats" ? " on" : "")} title={tx("Arşivlenmiş")} onClick={() => { setView("chats"); setArchivedMode(true); if (activeRef.current.endsWith("@newsletter")) setActive(""); }}><Icon name="archive" size={23} /></button>
        <div className="grow" data-tauri-drag-region />
        <button className={"railbtn watch" + (watch ? " live" : "")} title={watch ? tx("Mesaj izleme açık (kapatmak için tıkla)") : tx("Gelen mesajları AI ile izle")} onClick={toggleWatch}><WatchIcon on={watch} /></button>
        <button className={"railbtn" + (aiChatOpen ? " on" : "")} title={tx("AI sohbet: mesajlarına soru sor")} onClick={() => { setAiChatOpen(!aiChatOpen); setView("chats"); setInfoOpen(false); }}><Icon name="sparkles" size={23} /></button>
        <button className={"railbtn" + (mcpOpen ? " on" : "")} title={tx("MCP: Claude Code'u WhatsApp'a bağla")} onClick={() => setMcpOpen(true)}><Icon name="plug" size={23} /></button>
        <button className="railbtn" title={tx("Yıldızlı mesajlar")} onClick={() => setStarredOpen(true)}><Icon name="star" size={23} /></button>
        <button className="railbtn" title={tx("Ayarlar")} onClick={() => setSettings(true)}><Icon name="sliders" size={23} /></button>
        <button className="me" title="Profil" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setProfileMenu({ x: r.right + 8, y: r.top - 100 }); }}><Avatar name="Ben" id={me ? phoneOf(me) + "@s.whatsapp.net" : "me"} size={38} /></button>
      </nav>
      {view === "todo" ? (
        <TodoPane titleOf={titleOf} onOpen={(c, id) => { setActive(c); setFocusId(id); setView("todo"); }} />
      ) : view === "updates" ? (
        <UpdatesPane active={active} connected={status.state === "connected"} refreshKey={updKey}
          onChannel={(c) => { setChannelNames((n) => ({ ...n, [c.jid]: c.name })); setActive(c.jid); setFocusId(""); api.loadChannel(c.jid).then(refreshMessages).catch(() => {}); }}
          onStatus={setStatusOpen} />
      ) : <Sidebar onNewGroup={() => setNewGroup(true)} typingText={(j) => typingText(j, true)} chats={chats} labels={labels} active={active} archivedMode={archivedMode} archivedCount={archivedCount} connected={status.state === "connected"} titleOf={titleOf} fmt={fmt}
        onQuery={setSearchTerm} senderLabel={(m) => who(m).name} onSelect={(jid, id) => { setActive(jid); setFocusId(""); if (id) { api.countFrom(jid, id).then((n) => { if (n > limitRef.current) setLimit(Math.min(n + 40, 5000)); }).catch(() => {}); setTimeout(() => setFocusId(id), 0); } }} onToggleArchived={() => setArchivedMode(!archivedMode)} onChatMenu={openChatMenu} />}
      {aiChatOpen && view === "chats" ? (
        <AiChat config={cfg} onConfig={setCfg} onSettings={() => setSettings(true)} seed={aiChat} onClose={() => setAiChatOpen(false)} />
      ) : chat ? (
        <ChatView key={chat.jid} chat={chat} title={channelNames[chat.jid] || titleOf(chat.jid)} subtitle={chat.jid.endsWith("@newsletter") ? tx("Kanal") : typingText(chat.jid) || subtitle} isTyping={!!typingText(chat.jid)} messages={shown} loaded={messages.chat === active} me={me} meName={meName} focusId={focusId} who={who}
          hasMore={shown.length >= limit} onMore={() => setLimit((l) => l + PAGE)} onRefresh={() => { refreshMessages(); refreshChats(); }}
          onAiAction={aiAction} ap={aps[chat.jid] || AP_DEFAULT} onAp={(p) => setAp(chat.jid, p)}
          draft={draftsRef.current[chat.jid] || ""} setDraft={(s, silent) => setDraftFor(chat.jid, s, silent)}
          digest={digest && digest.chat === chat.jid ? digest : null} onDigestClose={() => { digestRun.current++; setDigest(null); }} urgency={chat.urgency} urgencyReason={chat.urgency_reason} onClearUrgency={() => done(api.setUrgency(chat.jid, 0, ""))} unreadAtOpen={openUnread.chat === chat.jid ? openUnread.n : 0} members={memberNames} groupMembers={groupInfo && groupInfo.jid === chat.jid ? groupInfo.info.members : undefined} onOpenInfo={() => { setInfoOpen(true); }} quoteName={quoteName} fmt={fmt}
          onChatMenu={openChatMenu} onForward={(ms) => setForwarding(ms)}
          onInfo={(m) => { const base: [string, string][] = [[tx("Gönderen"), who(m).name], [tx("Zaman"), new Date(m.ts * 1000).toLocaleString("tr-TR")], [tx("Tür"), m.kind], [tx("Durum"), m.from_me ? [tx("Gönderiliyor"), tx("Gönderildi"), tx("İletildi"), tx("Okundu")][Math.max(0, m.status)] || tx("Hata") : tx("Alındı")]];
            setInfo({ title: tx("Mesaj bilgisi"), lines: base });
            if (m.from_me && m.chat.endsWith("@g.us")) api.messageReceipts(m.chat, m.id).then((rows) => {
              const tm = (t: number) => new Date(t * 1000).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
              const rd = rows.filter((r) => r.read), dl = rows.filter((r) => !r.read && r.delivered), pe = rows.filter((r) => !r.delivered);
              const lines: [string, string][] = [...base, [tx("Okuyan"), `${rd.length} / ${rows.length}`], ...rd.map((r) => [r.name, tx("Okudu") + " " + tm(r.read)] as [string, string]), ...dl.map((r) => [r.name, tx("İletildi") + " " + tm(r.delivered)] as [string, string]), ...pe.map((r) => [r.name, "—"] as [string, string])];
              if (!rows.length) lines.push([tx("Not"), tx("Kimin okuduğu yalnızca uygulama açıkken gelen makbuzlardan bilinir; telefon bu bilgiyi sonradan aktarmaz.")]);
              setInfo({ title: tx("Mesaj bilgisi"), lines });
            }).catch(() => {});
          }} />
      ) : view === "updates" ? (
        <UpdatesHome mine={myStatus} me={me} onView={setStatusOpen} onPosted={() => setUpdKey((k) => k + 1)} />
      ) : (
        <section className="chatview empty-state" data-tauri-drag-region>
          <div className="big">AIWP</div>
          <p>{tx("Bir sohbet seç ya da numarayı arama kutusuna yaz.")}</p>
          <p className="muted">{tx("Mesajların uçtan uca şifreli; bu bilgisayarda saklanır.")}</p>
        </section>
      )}
      {infoOpen && chat && !wide && <div className="ip-backdrop" onClick={() => { setInfoOpen(false); setInfoJid(""); }} />}
      {infoOpen && chat && (() => {
        const pc: Chat = infoJid ? (byJid.get(infoJid) || ({ jid: infoJid, name: "", is_group: false, last_ts: 0, last_preview: "", unread: 0, pinned: false, archived: false, muted_until: 0, phone: people[infoJid]?.phone || "", favorite: false, labels: "", urgency: 0, urgency_reason: "", last_from: "", last_me: false, last_status: 0 } as Chat)) : chat;
        return (
          <InfoPanel key={pc.jid} chat={pc} title={titleOf(pc.jid)} phone={pc.is_group ? "" : formatPhone(pc.phone || (pc.jid.endsWith("@s.whatsapp.net") ? phoneOf(pc.jid) : ""))}
            group={pc.is_group && groupInfo && groupInfo.jid === pc.jid ? groupInfo.info : null} me={me} actions={infoActions(pc)} titleOf={titleOf}
            onClose={() => { setInfoOpen(false); setInfoJid(""); }} onOpenChat={(j) => { setInfoJid(""); setActive(j); setFocusId(""); }} onChanged={() => { loadGroup(); refreshChats(); }}
            onMute={(ms) => done(api.mute(pc.jid, ms))} onFavorite={() => done(api.setFavorite(pc.jid, !pc.favorite))} />
        );
      })()}
      <CallOverlay titleOf={titleOf} />
      <UpdateBanner />
      {mcpOpen && <McpModal onClose={() => setMcpOpen(false)} />}
      {newGroup && <NewGroupModal chats={chats} onClose={() => setNewGroup(false)} onCreated={(jid) => { setNewGroup(false); refreshChats(); setView("chats"); setArchivedMode(false); setActive(jid); setFocusId(""); flash(tx("Grup oluşturuldu")); }} />}
      {starredOpen && <StarredModal titleOf={titleOf} onClose={() => setStarredOpen(false)} onOpen={(c, id) => { setView("chats"); setArchivedMode(false); setActive(c); setFocusId(id); }} />}
      {settings && <Settings config={cfg} onChange={setCfg} onClose={() => setSettings(false)} onLogout={() => api.logout().then(() => setSettings(false))} />}
      {chatMenu && <Menu x={chatMenu.x} y={chatMenu.y} items={chatMenuItems(chatMenu.c)} onClose={() => setChatMenu(null)} />}
      {forwarding && <ForwardDialog title={forwarding.length > 1 ? tx("{0} mesajı ilet", forwarding.length) : tx("Mesajı ilet")} preview={(forwarding[0].text || forwarding[0].kind) + (forwarding.length > 1 ? "  +" + (forwarding.length - 1) : "")} chats={chats} titleOf={titleOf} onClose={() => setForwarding(null)}
        onSend={async (to) => {
          const ms = [...forwarding].sort((a, b) => a.ts - b.ts); setForwarding(null);
          const targets = Array.isArray(to) ? to : [to];
          try { for (const t of targets) for (const m of ms) { await api.forward(m.chat, m.id, t); if (ms.length > 1) await new Promise((r) => setTimeout(r, 350)); } flash(ms.length > 1 ? tx("{0} mesaj iletildi", ms.length) : tx("Mesaj iletildi")); refreshChats(); }
          catch (e) { flash(String(e)); }
        }} />}
      {picker && <ForwardDialog title={picker.title} preview="" chats={picker.onePerson ? chats.filter((c) => !c.is_group) : chats} titleOf={titleOf} onClose={() => setPicker(null)} onSend={(to) => { const p = picker; setPicker(null); p.cb(to); }} />}
      {info && (
        <div className="modal" onClick={() => setInfo(null)} onKeyDown={(e) => e.key === "Escape" && setInfo(null)}>
          <div className="modal-card small" onClick={(e) => e.stopPropagation()}>
            <header><h2>{info.title}</h2><button className="icon" onClick={() => setInfo(null)}><Icon name="x" size={20} /></button></header>
            <dl className="infolist">{info.lines.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          </div>
        </div>
      )}
      {profileMenu && <Menu x={profileMenu.x} y={profileMenu.y} onClose={() => setProfileMenu(null)} items={[
        { label: "Profilim", icon: "user", onClick: () => setProfile(true) },
        { label: tx("Ayarlar"), icon: "sliders", onClick: () => setSettings(true) },
        { sep: true },
        { label: tx("Oturumu kapat"), icon: "logout", danger: true, onClick: async () => { if (await ask(tx("WhatsApp oturumu kapatılsın mı? Yeniden QR okutman gerekir."), { title: tx("Oturumu kapat"), kind: "warning", okLabel: tx("Kapat"), cancelLabel: tx("Vazgeç") })) api.logout(); } },
      ]} />}
      {profile && (
        <div className="modal" onClick={() => setProfile(false)}>
          <div className="modal-card small" onClick={(e) => e.stopPropagation()} style={{ textAlign: "center" }}>
            <header><h2>Profilim</h2><button className="icon" onClick={() => setProfile(false)}><Icon name="x" size={20} /></button></header>
            <div style={{ margin: "18px 0 10px", display: "inline-block", position: "relative" }}>
              <Avatar name="Ben" id={phoneOf(me) + "@s.whatsapp.net"} size={150} />
              <button className="ip-camera" title={tx("Fotoğrafı değiştir")} onClick={async () => { const p = await open({ multiple: false, filters: [{ name: tx("Görsel"), extensions: ["png", "jpg", "jpeg", "webp"] }] }); if (typeof p === "string") api.setMyPicture(p).then(() => flash(tx("Profil fotoğrafı güncellendi"))).catch((e) => flash(String(e))); }}><Icon name="image" size={20} /></button>
            </div>
            <div style={{ fontSize: 18 }}>{formatPhone(phoneOf(me))}</div>
            <p className="muted">WhatsApp numaran</p>
          </div>
        </div>
      )}
      {statusOpen && <StatusViewer group={statusOpen} name={statusOpen.name} onClose={() => { setStatusOpen(null); setUpdKey((k) => k + 1); }} />}
      {viewerId && (() => {
        const items = shown.filter((m) => (m.kind === "image" || m.kind === "video"));
        if (!items.length) return null;
        return <MediaViewer items={items} startId={viewerId} nameOf={(m) => who(m).name === "Sen" ? "Sen" : who(m).name} avatarJid={(m) => (m.from_me ? phoneOf(me) + "@s.whatsapp.net" : m.sender)}
          onClose={() => setViewerId("")} onReply={(m) => window.dispatchEvent(new CustomEvent("reply-msg", { detail: { id: m.id } }))} onForward={(m) => setForwarding([m])} onDelete={(m) => api.deleteLocal(m.chat, m.id).then(refreshMessages)} />;
      })()}
      {lightbox && <div className="lightbox" onClick={() => setLightbox("")}><img src={lightbox} /></div>}
      {toast && <div className="toast global">{toast}</div>}
    </div>
    </SearchCtx.Provider>
  );
}

function ForwardDialog({ title, preview, chats, titleOf, onSend, onClose }: { title: string; preview: string; chats: Chat[]; titleOf: (j: string) => string; onSend: (to: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const list = chats.filter((c) => !q || titleOf(c.jid).toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card small" onClick={(e) => e.stopPropagation()}>
        <header><h2>{title}</h2><button className="icon" onClick={onClose}><Icon name="x" size={20} /></button></header>
        {preview && <p className="muted fwdprev">{preview}</p>}
        <div className="search"><Icon name="search" size={17} /><input autoFocus placeholder={tx("Sohbet ara")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="fwdlist">
          {list.slice(0, 80).map((c) => (
            <div key={c.jid} className="chat" onClick={() => onSend(c.jid)}><Avatar name={titleOf(c.jid)} id={c.jid} size={40} /><div className="meta"><div className="title">{titleOf(c.jid)}</div></div></div>
          ))}
        </div>
      </div>
    </div>
  );
}
