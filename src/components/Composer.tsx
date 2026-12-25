import { FileConfirm } from "./FileConfirm";
import { DateTimePicker } from "./DateTimePicker";
import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Avatar } from "./Avatar";
import { PersonaBox } from "./PersonaBox";
import type { Ap } from "../autopilot";
import { api, fileUrl, formatPhone, type Member, type Msg } from "../api";
import { fold } from "../search";
import { translateOne, type Xl } from "../xlate";
import { useAiRunner } from "../ai";
import { addSched, fmtAt, listSched, presets, removeSched, type Sched } from "../scheduler";
import { searchEmoji, pushRecent, type Emoji } from "../emoji";
import { EmojiPicker } from "./EmojiPicker";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";
import { MediaEditor, isMediaPath } from "./MediaEditor";
import { tx } from "../i18n";

type Props = {
  chat: string; reply: Msg | null; replyName: string; personaName: string; onCancelReply: () => void; onSent: () => void;
  draft: string; setDraft: (s: string, silent?: boolean) => void; groupMembers?: Member[]; xl?: Xl; edit?: Msg | null; onCancelEdit?: () => void; ap: Ap; onAp: (p: Partial<Ap>) => void;
};

/** İmleçten önceki ":kelime" parçası (boşluk/başlangıçtan sonra) */
function colonToken(text: string, caret: number) {
  const m = text.slice(0, caret).match(/(?:^|\s):([\p{L}\p{N}_+-]{1,30})$/u);
  return m ? { q: m[1], start: caret - m[1].length - 1 } : null;
}

export function Composer({ chat, reply, replyName, personaName, onCancelReply, onSent, draft: parentDraft, setDraft: setParentDraft, groupMembers, xl, edit, onCancelEdit, ap, onAp }: Props) {
  // Yazarken App'in tamamı yeniden çizilmesin: taslak burada yerel tutulur, üst bileşene gecikmeli yansıtılır.
  const [draft, setDraftLocal] = useState(parentDraft);
  const pushed = useRef(parentDraft), pushT = useRef(0), latest = useRef(parentDraft);
  const setDraft = (v: string) => {
    latest.current = v; setDraftLocal(v);
    clearTimeout(pushT.current);
    pushT.current = window.setTimeout(() => { pushed.current = latest.current; setParentDraft(latest.current, true); }, 600);
  };
  useEffect(() => { if (parentDraft !== pushed.current) { pushed.current = parentDraft; latest.current = parentDraft; setDraftLocal(parentDraft); } }, [parentDraft]);
  useEffect(() => () => { clearTimeout(pushT.current); if (latest.current !== pushed.current) setParentDraft(latest.current, true); }, []); // eslint-disable-line
  const [panel, setPanel] = useState<"" | "emoji" | "stickers">("");
  const [apOpen, setApOpen] = useState(false);
  const [schedOpen, setSchedOpen] = useState(false);
  const [docs, setDocs] = useState<string[] | null>(null);
  const [customAt, setCustomAt] = useState<number | null>(null);
  const [pending, setPending] = useState<Sched[]>([]);
  useEffect(() => { const f = () => setPending(listSched(chat)); f(); window.addEventListener("sched-changed", f); return () => window.removeEventListener("sched-changed", f); }, [chat]);
  const doSched = (at: number) => {
    const t = draft.trim(); if (!t || at <= Date.now()) return;
    addSched(chat, t, at); setDraft(""); setSchedOpen(false); setCustomAt(null);
    window.dispatchEvent(new CustomEvent("toast", { detail: tx("Zamanlandı:") + fmtAt(at) + tx("(uygulama açıkken gönderilir)") }));
  };
  const runAi = useAiRunner();
  const xlRef = useRef(xl); xlRef.current = xl;
  const [aiw, setAiw] = useState<"" | "menu" | "busy">("");
  const rewrite = async (how: string) => {
    const t = draft.trim(); if (!t) return;
    setAiw("busy");
    try {
      const r = await runAi([{ role: "user", content: t }], { system: `Sen bir yazım asistanısın. Kullanıcının WhatsApp mesaj taslağını şu talimata göre yeniden yaz: ${how}. Anlamı değiştirme, bilgi ekleme, açıklama yazma. Taslağın dilini koru (talimat çeviri değilse). SADECE yeni mesaj metnini döndür, tırnak veya başlık ekleme.` });
      const out = r.trim().replace(/^["“]|["”]$/g, "");
      if (out) setDraft(out);
    } catch (e) { fail("AI: " + e); }
    setAiw("");
  };
  // AI cevap önerileri: sohbetin son mesajlarına bakıp 3 farklı taslak sunar (hiçbiri kendiliğinden gönderilmez)
  const [sugg3, setSugg3] = useState<string[] | "busy" | null>(null);
  useEffect(() => { setSugg3(null); }, [chat]);
  const suggestReplies = async () => {
    setAiw(""); setSugg3("busy");
    try {
      const msgs = await api.messages(chat, undefined, 25);
      if (!msgs.length) { setSugg3(null); return; }
      const persona = await api.personaGet(chat).catch(() => "");
      const tr = msgs.slice(-25).filter((m) => !m.deleted).map((m) => `${m.from_me ? "Ben" : "Karşı taraf"}: ${m.text || ({ image: "[fotoğraf]", video: "[video]", ptt: "[sesli mesaj]", audio: "[ses]", document: "[belge]", sticker: "[çıkartma]" } as Record<string, string>)[m.kind] || ""}`).join("\n");
      const r = await runAi([{ role: "user", content: `Sohbet:\n${tr}\n\nBen olarak bir sonraki mesajım için 3 farklı cevap öner: (1) çok kısa, (2) kibar ve orta uzunlukta, (3) ayrıntılı. Karar/söz/onay verme gerektiyorsa bunu açıkça ben seçeyim diye nötr tut. Yalnızca JSON dizisi ver: ["...","...","..."]` }], { system: `Sen kullanıcının yerine WhatsApp cevap taslağı yazan bir asistansın. Kullanıcının diliyle ve doğal üslubuyla yaz; bilgi uydurma. ${persona ? "Kullanıcının bu kişi hakkındaki notu: " + persona : ""}` });
      const m = r.match(/\[[\s\S]*\]/); const arr = m ? (JSON.parse(m[0]) as unknown[]).map((x) => String(x).trim()).filter(Boolean).slice(0, 3) : [];
      setSugg3(arr.length ? arr : null);
      if (!arr.length) fail(tx("AI öneri üretemedi"));
    } catch (e) { setSugg3(null); fail("AI: " + e); }
  };
  const [stTab, setStTab] = useState<"fav" | "recent">("fav");
  const [stickers, setStickers] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  // Çeviri modunda gönderim aşamaları ve yaklaşık ilerleme
  const [prog, setProg] = useState<{ steps: { label: string; est: number }[]; i: number; t0: number; t00: number } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => { if (!prog) return; const iv = setInterval(() => setTick((n) => n + 1), 200); return () => clearInterval(iv); }, [!!prog]); // eslint-disable-line
  const stepTo = (i: number) => setProg((p) => (p ? { ...p, i, t0: Date.now() } : p));
  const [caret, setCaret] = useState(0);
  const [sel, setSel] = useState(0);
  const [dismissed, setDismissed] = useState("");
  const [attach, setAttach] = useState<{ x: number; y: number } | null>(null);
  const [poll, setPoll] = useState<{ q: string; opts: string[]; multi: boolean } | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const ta = useRef<HTMLTextAreaElement>(null);
  const typingTimer = useRef<number>(0);

  // @ ile kişi etiketleme (gruplarda)
  const picked = useRef<{ label: string; user: string; jid: string }[]>([]);
  const atTok = (() => { if (!groupMembers) return null; const m = draft.slice(0, caret).match(/(?:^|\s)@([^\s@]{0,20})$/u); return m ? { q: m[1], start: caret - m[1].length - 1 } : null; })();
  const mlabel = (m: Member) => (m.name && m.saved ? m.name : m.name || (m.phone ? formatPhone(m.phone) : "+" + m.user));
  const mlist: Member[] = useMemo(() => {
    if (!atTok || !groupMembers) return [];
    const q = fold(atTok.q);
    const seenM = new Set<string>();
    return groupMembers.filter((m) => !seenM.has(m.jid) && !!seenM.add(m.jid)).filter((m) => !q || fold(mlabel(m)).includes(q) || (m.phone || "").includes(q) || m.user.includes(q)).slice(0, 8);
  }, [atTok?.q, groupMembers]); // eslint-disable-line
  const [msel, setMsel] = useState(0);
  useEffect(() => { setMsel(0); }, [atTok?.q]);
  useEffect(() => { picked.current = []; }, [chat]);
  const applyMention = (m: Member) => {
    if (!atTok) return;
    const label = mlabel(m).replace(/\s+/g, " ");
    picked.current.push({ label, user: m.user, jid: m.jid });
    const ins = "@" + label + " ";
    const next = draft.slice(0, atTok.start) + ins + draft.slice(caret);
    const pos = atTok.start + ins.length;
    setDraft(next);
    requestAnimationFrame(() => { ta.current?.focus(); ta.current?.setSelectionRange(pos, pos); setCaret(pos); });
  };

  const tok = colonToken(draft, caret);
  const sugg: Emoji[] = useMemo(() => (tok && tok.q !== dismissed ? searchEmoji(tok.q, 12) : []), [tok?.q, dismissed]); // eslint-disable-line
  useEffect(() => { setSel(0); }, [tok?.q]);

  const loadStickers = () => { const refresh = () => api.stickerItems().then((x) => { setStickers(x.favorites); setRecent(x.recent); }); refresh(); api.fetchOldStickers().then((n) => { if (n) refresh(); }).catch(() => {}); };
  useEffect(() => { loadStickers(); }, []);
  useEffect(() => { if (panel === "stickers") loadStickers(); }, [panel]);
  useEffect(() => { if (ta.current) { ta.current.style.height = "auto"; ta.current.style.height = Math.min(ta.current.scrollHeight, 150) + "px"; } }, [draft]);
  useEffect(() => {
    ta.current?.focus(); setPanel(""); setDismissed("");
    // Listeden tıklanan düğme odağı geri alabiliyor: kısa gecikmelerle yeniden odakla
    const t1 = window.setTimeout(() => ta.current?.focus(), 60), t2 = window.setTimeout(() => ta.current?.focus(), 250);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [chat]);
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent).detail?.chat === chat && !document.querySelector(".modal, .viewer")) ta.current?.focus(); };
    window.addEventListener("composer-focus", h); return () => window.removeEventListener("composer-focus", h);
  }, [chat]);
  // Panel açıkken Esc ile kapat
  useEffect(() => {
    if (!panel) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { setPanel(""); ta.current?.focus(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [panel]);

  const fail = (e: unknown) => { setErr(String(e)); setTimeout(() => setErr(""), 5000); };

  const insert = (txt: string) => {
    const el = ta.current;
    const pos = el ? el.selectionStart : draft.length;
    const next = draft.slice(0, pos) + txt + draft.slice(el ? el.selectionEnd : pos);
    setDraft(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(pos + txt.length, pos + txt.length); setCaret(pos + txt.length); });
  };

  const applySugg = (e: Emoji) => {
    if (!tok) return;
    pushRecent(e.e);
    const next = draft.slice(0, tok.start) + e.e + " " + draft.slice(caret);
    const pos = tok.start + e.e.length + 1;
    setDraft(next);
    requestAnimationFrame(() => { ta.current?.setSelectionRange(pos, pos); setCaret(pos); });
  };

  // ---- sesli mesaj ----
  const [rec, setRec] = useState<{ t0: number } | null>(null);
  const [recSec, setRecSec] = useState(0);
  const recRef = useRef<{ mr: MediaRecorder; stream: MediaStream; chunks: Blob[]; cancel: boolean } | null>(null);
  useEffect(() => { if (!rec) return; const iv = setInterval(() => setRecSec(Math.floor((Date.now() - rec.t0) / 1000)), 250); return () => clearInterval(iv); }, [rec]);
  const startRec = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const st = { mr, stream, chunks: [] as Blob[], cancel: false };
      recRef.current = st;
      mr.ondataavailable = (e) => e.data.size && st.chunks.push(e.data);
      mr.onstop = async () => {
        st.stream.getTracks().forEach((t) => t.stop());
        recRef.current = null;
        if (st.cancel || !st.chunks.length) return;
        const type = mr.mimeType || mime || "audio/mp4";
        const ext = type.includes("ogg") ? "ogg" : type.includes("webm") ? "weba" : "m4a";
        try {
          const buf = new Uint8Array(await new Blob(st.chunks, { type }).arrayBuffer());
          const p = await api.saveTemp(`voice.${ext}`, Array.from(buf));
          if (xlRef.current?.on) {
            // Çeviri modu: ses yazıya çevrilir, seçilen dile çevrilip metin olarak gönderilir
            const ts = await api.ttsStatus().catch(() => null);
            const clone = !!(ts?.installed && ts.voice);
            setProg({ steps: [{ label: tx("Ses yazıya çevriliyor"), est: 4000 }, { label: tx("Metin çevriliyor"), est: 3000 }, ...(clone ? [{ label: tx("Klonlanan sesinle okunuyor"), est: 16000 }] : []), { label: tx("Gönderiliyor"), est: 2000 }], i: 0, t0: Date.now(), t00: Date.now() });
            const tr = (await api.transcribeAudio(p)).trim();
            if (!tr) throw new Error(tx("Ses anlaşılamadı, gönderilmedi"));
            stepTo(1);
            const out = await translateOne(runAi, tr, xlRef.current.lang);
            let spoke = false;
            stepTo(2);
            if (clone) {
              try { const ogg = await api.ttsSpeak(out, xlRef.current.lang); await api.sendFile(chat, ogg, { voice: true, quoteId: reply?.id }); spoke = true; } catch (er) { fail(tx("Ses klonu çalışmadı, yazı olarak gönderiliyor:") + er); }
            }
            stepTo(clone ? 3 : 2);
            if (!spoke) await api.sendText(chat, out + "\n\n🇹🇷 🎙 " + tr, reply?.id);
            else await api.sendText(chat, "🇹🇷 🎙 " + tr);
          } else await api.sendFile(chat, p, { voice: true, quoteId: reply?.id });
          onCancelReply(); onSent();
        } catch (e) { fail(e); }
        setProg(null);
      };
      mr.start();
      setRec({ t0: Date.now() }); setRecSec(0);
    } catch (e) { fail(tx("Mikrofona erişilemedi: izin verilmemiş olabilir (") + String(e) + ")"); }
  };
  const stopRec = (cancel: boolean) => { const r = recRef.current; if (!r) return; r.cancel = cancel; setRec(null); if (r.mr.state !== "inactive") r.mr.stop(); };
  useEffect(() => () => { const r = recRef.current; if (r) { r.cancel = true; if (r.mr.state !== "inactive") r.mr.stop(); } }, []);

  // Yanıtla'ya (çift tık dahil) basınca hemen yazmaya devam edilebilsin.
  useEffect(() => {
    if (!reply) return;
    const f = () => { window.getSelection()?.removeAllRanges(); ta.current?.focus(); };
    f(); const t1 = window.setTimeout(f, 30), t2 = window.setTimeout(f, 150);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [reply?.id]); // eslint-disable-line
  useEffect(() => { if (edit) { setDraft(edit.text); setTimeout(() => ta.current?.focus(), 30); } }, [edit?.id]); // eslint-disable-line
  const send = async () => {
    const t = draft.trim();
    if (!t) return;
    if (edit) {
      setDraft(""); const m = edit; onCancelEdit?.();
      try { if (t !== m.text) await api.editMessage(m.chat, m.id, t); onSent(); } catch (e) { fail(e); }
      return;
    }
    setDraft("");
    let out = t; const mentions: string[] = [];
    if (xl?.on) {
      setSending(true);
      setProg({ steps: [{ label: tx("Metin çevriliyor"), est: 3000 }, { label: tx("Gönderiliyor"), est: 1200 }], i: 0, t0: Date.now(), t00: Date.now() });
      try { const en = await translateOne(runAi, t, xl.lang); if (!en) throw new Error(tx("boş çeviri")); out = en + "\n\n🇹🇷 " + t; }
      catch (e) { setSending(false); setProg(null); setDraft(t); fail(tx("Çevrilemedi, gönderilmedi:") + e); return; }
      setSending(false); stepTo(1);
    }
    for (const p of picked.current) { const tag = "@" + p.label; if (out.includes(tag)) { out = out.split(tag).join("@" + p.user); if (!mentions.includes(p.jid)) mentions.push(p.jid); } }
    picked.current = [];
    try { await api.sendText(chat, out, reply?.id, mentions); onCancelReply(); onSent(); } catch (e) { setDraft(t); fail(e); }
    setProg(null);
  };

  const [editing, setEditing] = useState<string[] | null>(null);
  const openEditor = (paths: string[]) => {
    const media = paths.filter(isMediaPath), rest = paths.filter((p) => !isMediaPath(p));
    if (rest.length) setDocs(rest);
    if (media.length) setEditing(media);
  };
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent).detail as { chat: string; paths: string[] }; if (d.chat === chat) openEditor(d.paths); };
    window.addEventListener("compose-media", h);
    return () => window.removeEventListener("compose-media", h);
  });
  const sendPaths = async (paths: string[], asSticker = false) => {
    for (const p of paths) {
      try { await api.sendFile(chat, p, { asSticker, quoteId: reply?.id }); } catch (e) { fail(e); }
    }
    onCancelReply(); onSent();
  };

  const pick = async (kind: "any" | "media" | "sticker") => {
    const filters = kind === "media" ? [{ name: tx("Fotoğraf ve video"), extensions: ["png", "jpg", "jpeg", "gif", "webp", "mp4", "mov", "m4v"] }] : kind === "sticker" ? [{ name: tx("Görsel"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }] : undefined;
    const sel = await open({ multiple: true, filters });
    if (!sel) return;
    const list = Array.isArray(sel) ? sel : [sel];
    if (kind === "sticker") await sendPaths(list, true); else openEditor(list);
  };

  const addSticker = async () => {
    const s = await open({ multiple: true, filters: [{ name: tx("Görsel"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }] });
    if (!s) return;
    for (const p of Array.isArray(s) ? s : [s]) { try { await api.addSticker(p); } catch (e) { fail(e); } }
    loadStickers();
  };

  const onPaste = async (e: React.ClipboardEvent) => {
    const f = Array.from(e.clipboardData.files)[0];
    if (!f) return;
    e.preventDefault();
    const data = Array.from(new Uint8Array(await f.arrayBuffer()));
    openEditor([await api.saveTemp(f.name || "yapistirilan.png", data)]);
  };

  const onType = (v: string, c: number) => {
    setDraft(v); setCaret(c); setDismissed("");
    api.typing(chat, true).catch(() => {});
    clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => api.typing(chat, false).catch(() => {}), 2500);
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mlist.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setMsel((msel + 1) % mlist.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setMsel((msel - 1 + mlist.length) % mlist.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); applyMention(mlist[msel]); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDraft(draft.slice(0, atTok!.start) + draft.slice(caret)); return; }
    }
    if (sugg.length) {
      if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); setSel((sel + 1) % sugg.length); return; }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); setSel((sel - 1 + sugg.length) % sugg.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); applySugg(sugg[sel]); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDismissed(tok?.q || ""); return; }
    }
    if (e.key === "Escape") {
      if (edit) { onCancelEdit?.(); setDraft(""); return; }
      if (panel) { setPanel(""); return; }
      if (reply) { onCancelReply(); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  return (
    <div className="composer-wrap">
      {err && <div className="toast">{err}</div>}
      {prog && (() => {
        const el = Date.now() - prog.t0, cur = prog.steps[prog.i];
        const total = prog.steps.reduce((a, x) => a + x.est, 0), done = prog.steps.slice(0, prog.i).reduce((a, x) => a + x.est, 0);
        const pct = Math.min(97, Math.round(((done + cur.est * (1 - Math.exp(-el / cur.est))) / total) * 100));
        const left = Math.max(1, Math.ceil((total - done - Math.min(el, cur.est * 0.9)) / 1000));
        return (
          <div className="xlprog">
            <div className="xlp-top"><b>{cur.label}…</b><span>{pct}% · ~{left} {tx("sn")}</span></div>
            <div className="xlp-bar"><i style={{ width: pct + "%" }} /></div>
            <div className="xlp-steps">{prog.steps.map((x, k) => <span key={k} className={k < prog.i ? "done" : k === prog.i ? "now" : ""}>{k < prog.i ? "✓" : k === prog.i ? "●" : "○"} {x.label}</span>)}</div>
          </div>
        );
      })()}
      {xl?.on && <div className="xlbar">{tx("🌐 Çeviri modu: Türkçe yaz,")} <b>{xl.lang}</b> {tx("olarak gider (altına Türkçen eklenir)")}{sending ? tx("· çevriliyor…") : ""}</div>}
      {edit && (
        <div className="replybar">
          <div className="rb-in"><b>{tx("Mesajı düzenle")}</b><div>{edit.text}</div></div>
          <button className="icon" onClick={() => { onCancelEdit?.(); setDraft(""); }}><Icon name="x" size={18} /></button>
        </div>
      )}
      {reply && !edit && (
        <div className="replybar">
          <div className="rb-in"><b>{reply.from_me ? "Sen" : replyName}</b><div>{reply.text || { image: tx("Fotoğraf"), video: tx("Video"), ptt: tx("Ses mesajı"), audio: tx("Ses"), sticker: tx("Çıkartma"), document: tx("Belge") }[reply.kind as string] || ""}</div></div>
          <button className="icon" onClick={onCancelReply}><Icon name="x" size={18} /></button>
        </div>
      )}
      {mlist.length > 0 && (
        <div className="mentsugg">
          {mlist.map((m, i) => <button key={m.jid} className={i === msel ? "on" : ""} onMouseEnter={() => setMsel(i)} onMouseDown={(ev) => { ev.preventDefault(); applyMention(m); }}>
            <Avatar name={mlabel(m)} id={m.jid} size={28} /><span>{mlabel(m)}</span>{m.phone && m.name && <small>{formatPhone(m.phone)}</small>}</button>)}
        </div>
      )}
      {sugg.length > 0 && (
        <div className="emojisugg">
          <div className="es-row">
            {sugg.map((e, i) => <button key={e.e} className={i === sel ? "on" : ""} onMouseEnter={() => setSel(i)} onMouseDown={(ev) => { ev.preventDefault(); applySugg(e); }}>{e.e}</button>)}
          </div>
          <div className="es-name">:{tok?.q} · {sugg[sel]?.n}</div>
        </div>
      )}
      {panel === "emoji" && (
        <div className="popover"><EmojiPicker onPick={(e) => insert(e)} onClose={() => { setPanel(""); ta.current?.focus(); }} /></div>
      )}
      {ap.on && (
        <div className={"apbar" + (ap.urgent ? " urgent" : "")}>
          <Icon name="sparkles" size={16} />
          <div className="aptxt"><b>{ap.urgent ? "Acil olabilir, AI cevap vermedi" : Date.now() < ap.pausedUntil ? tx("AI oyalama beklemede (sen yazdın)") : tx("AI seni oyalıyor")}</b>
            <span>{ap.status ? ap.status + (ap.summary ? " · " : "") : ""}{ap.summary ? "Ne istiyor: " + ap.summary : ap.status ? "" : tx("Yeni mesaj gelince AI kısa, karar vermeyen cevaplar yazar.")}{ap.count ? tx("· {0} mesaj gönderdi", ap.count) : ""}</span></div>
          <button onClick={() => onAp({ on: false })}>Durdur</button>
        </div>
      )}
      {sugg3 && (
        <div className="aisugg">
          {sugg3 === "busy" ? <span className="muted"><Icon name="sparkles" size={14} /> {tx("AI cevap önerileri hazırlanıyor…")}</span> : <>
            {sugg3.map((s, i) => <button key={i} title={s} onClick={() => { setDraft(s); setSugg3(null); ta.current?.focus(); }}>{s}</button>)}
            <button className="x" title={tx("Kapat")} onClick={() => setSugg3(null)}><Icon name="x" size={14} /></button>
          </>}
        </div>
      )}
      {aiw === "menu" && (
        <div className="popover aiwpop">
          <button onClick={suggestReplies}><Icon name="sparkles" size={15} /> {tx("Cevap öner (3 taslak)")}</button>
          {[[tx("Yazımı düzelt"), tx("yazım ve noktalama hatalarını düzelt, üslubu koru")], ["Daha kibar", tx("daha kibar ve nazik bir üslupla")], [tx("Daha kısa"), tx("anlamı koruyarak daha kısa ve net")], ["Daha resmî", tx("resmî ve profesyonel bir üslupla")], ["Daha samimi", tx("samimi, sıcak ve günlük konuşma diliyle")], [tx("İngilizceye çevir"), tx("İngilizceye çevir")], [tx("Türkçeye çevir"), tx("Türkçeye çevir")]].map(([l, h]) => <button key={l} onClick={() => { setAiw(""); rewrite(h); }}>{l}</button>)}
        </div>
      )}
      {schedOpen && (
        <div className="popover schedpop">
          <div className="sp-head"><Icon name="clock" size={18} /><b>{tx("Zamanlı gönder")}</b><button className="icon" onClick={() => setSchedOpen(false)}><Icon name="x" size={16} /></button></div>
          {draft.trim() ? <>
            <div className="sp-prev">{draft.trim().slice(0, 90)}</div>
            <div className="schedbtns">{presets().map((p) => <button key={p.label} onClick={() => doSched(p.at)}><span>{p.label}</span><small>{fmtAt(p.at)}</small></button>)}</div>
            <div className="sp-sep"><span>{tx("ya da özel zaman seç")}</span></div>
            <DateTimePicker value={customAt} onChange={setCustomAt} />
            <button className="pill sp-go" disabled={!customAt || customAt <= Date.now()} onClick={() => customAt && doSched(customAt)}><Icon name="send" size={16} /> {tx("Zamanla")}</button>
          </> : <p className="muted">{tx("Zamanlamak için önce mesajı yaz.")}</p>}
          {pending.length > 0 && <><div className="ip-h">{tx("Bu sohbette bekleyenler")}</div>
            {pending.map((s) => <div key={s.id} className="schedrow"><span><b>{fmtAt(s.at)}</b> {s.text.slice(0, 60)}</span><button className="icon" title={tx("İptal")} onClick={() => removeSched(s.id)}><Icon name="x" size={16} /></button></div>)}</>}
          <p className="muted small">{tx("Mesajlar uygulama açıkken saati gelince gönderilir.")}</p>
        </div>
      )}
      {apOpen && (
        <div className="popover appop">
          <b>{tx("AI'a bağla · oyalama modu")}</b>
          <p className="muted">{tx("Açıkken bu kişi yazınca AI senin yerine kısa, kibar ve")} <u>karar vermeyen</u> {tx("cevaplar yazar; ne istediğini sana özetler. Senin gibi, senin ağzından yazar; söz vermez, onaylamaz, bilgi uydurmaz. \"Bot musun?\" diye ciddi biçimde sorulursa insan olduğunu iddia etmez, cevap yazmayı bırakıp seni uyarır; acil görünen bir şey olursa cevap yazmaz, seni uyarır. Sen bu sohbete yazarsan 10 dk durur. Uygulama açık olmalı.")}</p>
          <label className="mcprow"><input type="checkbox" checked={ap.on} onChange={(e) => onAp({ on: e.target.checked, urgent: false, pausedUntil: 0 })} /> <b>{ap.on ? tx("Açık") : tx("Kapalı")}</b></label>
          <textarea rows={2} placeholder={tx("Bu seferlik talimat (isteğe bağlı): örn. 'Bugün müsait değilim, yarın döneceğim de.'")} value={ap.note} onChange={(e) => onAp({ note: e.target.value })} />
          <PersonaBox jid={chat} name={personaName} compact />
          <button className="pill" onClick={() => setApOpen(false)}>{tx("Tamam")}</button>
        </div>
      )}
      {panel === "stickers" && (
        <div className="popover stickers">
          <div className="sthead">
            <div className="sttabs">
              <button className={stTab === "fav" ? "on" : ""} onClick={() => setStTab("fav")}>{tx("★ Favoriler")}{stickers.length ? ` · ${stickers.length}` : ""}</button>
              <button className={stTab === "recent" ? "on" : ""} onClick={() => setStTab("recent")}>{tx("Son kullanılanlar")}{recent.length ? ` · ${recent.length}` : ""}</button>
            </div>
            <button className="pill" onClick={addSticker}><Icon name="plus" size={15} /> {tx("Görselden ekle")}</button>
          </div>
          <div className="stgrid">
            {stTab === "fav" && stickers.length === 0 && <p className="muted">{tx("Henüz favori çıkartma yok. \"Son kullanılanlar\" sekmesinde bir çıkartmanın üstündeki yıldıza bas, sohbetteki çıkartmaya sağ tıklayıp \"Favorilere ekle\" de ya da bilgisayarından görsel ekle.")}</p>}
            {stTab === "recent" && recent.length === 0 && <p className="muted">{tx("Sohbetlerde gördüğün ve gönderdiğin çıkartmalar burada listelenir.")}</p>}
            {(stTab === "fav" ? stickers : recent).map((s) => (
              <div key={s} className="st" onClick={() => { sendPaths([s], true); setPanel(""); }}>
                <img src={fileUrl(s)} />
                <button className={"stfav" + (stTab === "fav" ? " on" : "")} title={stTab === "fav" ? tx("Favorilerden çıkar") : tx("Favorilere ekle")}
                  onClick={async (e) => { e.stopPropagation(); try { if (stTab === "fav") await api.deleteSticker(s); else await api.favoriteSticker(s); } catch (x) { fail(x); } loadStickers(); }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill={stTab === "fav" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9z" /></svg>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      {docs && <FileConfirm paths={docs} chatName={personaName} onClose={() => setDocs(null)} onSend={async (list, caption) => {
        setDocs(null);
        let first = true;
        for (const f of list) { try { await api.sendFile(chat, f, { caption: first && caption ? caption : undefined, quoteId: first ? reply?.id : undefined }); } catch (e) { fail(e); } first = false; }
        onCancelReply(); onSent();
      }} />}
      {editing && <MediaEditor files={editing} chat={chat} onClose={() => setEditing(null)} onSend={async (items) => {
        setEditing(null);
        let first = true;
        for (const it of items) { try { await api.sendFile(chat, it.path, { caption: it.caption || undefined, quoteId: first ? reply?.id : undefined }); } catch (e) { fail(e); } first = false; }
        onCancelReply(); onSent();
      }} />}
      {rec && (
        <div className="composer recording">
          <button className="icon big" title={tx("İptal")} onClick={() => stopRec(true)}><Icon name="trash" size={24} /></button>
          <div className="rec-mid"><i className="rec-dot" /><span className="rec-t">{Math.floor(recSec / 60)}:{String(recSec % 60).padStart(2, "0")}</span><span className="rec-bars">{Array.from({ length: 28 }, (_, i) => <b key={i} style={{ animationDelay: `${(i % 7) * 0.12}s` }} />)}</span><small>Kaydediliyor…</small></div>
          <button className="sendbtn" title={tx("Gönder")} onClick={() => stopRec(false)}><Icon name="send" size={22} /></button>
        </div>
      )}
      <div className="composer" style={rec ? { display: "none" } : undefined}>
        <button className={"icon big" + (panel ? " on" : "")} title={tx("Emoji ve çıkartma")} onClick={() => setPanel(panel ? "" : "emoji")}><Icon name="smile" size={26} /></button>
        <button className="icon big" title={tx("Ekle")} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAttach({ x: r.left, y: r.top }); }}><Icon name="plus" size={26} /></button>
        <div className="inputbox">
          <textarea ref={ta} rows={1} placeholder={tx("Bir mesaj yazın")} value={draft}
            onChange={(e) => onType(e.target.value, e.target.selectionStart)}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onClick={(e) => setCaret(e.currentTarget.selectionStart)}
            onPaste={onPaste} onKeyDown={onKey} />
        </div>
        {draft.trim().length > 0 && <>
          <button className={"icon big" + (aiw ? " on" : "")} title={tx("AI ile yaz: düzelt, kibarlaştır, kısalt, çevir")} disabled={aiw === "busy"} onClick={() => setAiw(aiw === "menu" ? "" : "menu")}><Icon name="wand" size={24} className={aiw === "busy" ? "spin" : ""} /></button>
          <button className={"icon big" + (schedOpen ? " on" : "")} title={tx("Zamanlı gönder")} onClick={() => setSchedOpen((v) => !v)}><Icon name="clock" size={24} /></button>
        </>}
        {pending.length > 0 && !draft.trim() && <button className="icon big" title={pending.length + tx("zamanlanmış mesaj")} onClick={() => setSchedOpen((v) => !v)}><Icon name="clock" size={24} /><b className="schedn">{pending.length}</b></button>}
        {panel && <div className="seg"><button className={panel === "emoji" ? "on" : ""} onClick={() => setPanel("emoji")}>Emoji</button><button className={panel === "stickers" ? "on" : ""} onClick={() => setPanel("stickers")}>{tx("Çıkartma")}</button></div>}
        {!chat.endsWith("@g.us") && <button className={"icon big ai" + (ap.on ? " busy" : "")} title={ap.on ? tx("AI bu sohbette seni oyalıyor") : tx("AI'a bağla: müsait değilken seni oyalasın")} onClick={() => setApOpen((v) => !v)}><Icon name="sparkles" size={24} /></button>}
        {draft.trim() ? <button className="sendbtn" onClick={send} title={tx("Gönder")}><Icon name="send" size={22} /></button>
          : <button className="sendbtn mic" onClick={startRec} title={tx("Sesli mesaj kaydet")}><Icon name="mic" size={22} /></button>}
      </div>
      {attach && <AttachPop x={attach.x} y={attach.y} onClose={() => setAttach(null)} items={[
        { label: tx("Dosya"), icon: "file", color: "#3b8cf0", onClick: () => pick("any") },
        { label: tx("Fotoğraflar ve videolar"), icon: "image", color: "#4aa3f5", onClick: () => pick("media") },
        { label: tx("Çıkartma"), icon: "sticker", color: "#21c063", onClick: () => setPanel("stickers") },
        { label: tx("Anket"), icon: "sliders", color: "#e6a23c", onClick: () => setPoll({ q: "", opts: ["", ""], multi: false }) },
        { label: tx("Kişi"), icon: "user", color: "#f0643c", onClick: () => window.dispatchEvent(new CustomEvent("pick-contact", { detail: { chat } })) },
      ]} />}
      {poll && (
        <div className="modal" onClick={() => setPoll(null)}>
          <div className="modal-card small" onClick={(e) => e.stopPropagation()}>
            <header><h2>{tx("Anket oluştur")}</h2><button className="icon" onClick={() => setPoll(null)}><Icon name="x" size={20} /></button></header>
            <div className="form" style={{ background: "none", padding: 0 }}>
              <label>Soru<input autoFocus value={poll.q} onChange={(e) => setPoll({ ...poll, q: e.target.value })} /></label>
              {poll.opts.map((o, i) => <label key={i}>{tx("Seçenek")} {i + 1}<input value={o} onChange={(e) => setPoll({ ...poll, opts: poll.opts.map((x, j) => (j === i ? e.target.value : x)) })} /></label>)}
              {poll.opts.length < 12 && <button className="pill" onClick={() => setPoll({ ...poll, opts: [...poll.opts, ""] })}><Icon name="plus" size={15} /> {tx("Seçenek ekle")}</button>}
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={poll.multi} onChange={(e) => setPoll({ ...poll, multi: e.target.checked })} /> Birden fazla cevaba izin ver</label>
              <button className="btnp" disabled={!poll.q.trim() || poll.opts.filter((o) => o.trim()).length < 2}
                onClick={async () => { const p = poll; setPoll(null); try { await api.sendPoll(chat, p.q.trim(), p.opts.map((o) => o.trim()).filter(Boolean), p.multi); onSent(); } catch (e) { fail(e); } }}>{tx("Gönder")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

type AttachItem = { label: string; icon: IconName; color: string; onClick: () => void };
function AttachPop({ x, y, items, onClose }: { x: number; y: number; items: AttachItem[]; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const d = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest(".attachpop")) onClose(); };
    window.addEventListener("keydown", k, true); window.addEventListener("mousedown", d, true);
    return () => { window.removeEventListener("keydown", k, true); window.removeEventListener("mousedown", d, true); };
  }, [onClose]);
  return createPortal(
    <div className="attachpop" style={{ left: Math.max(8, x - 6), bottom: window.innerHeight - y + 10 }}>
      {items.map((it) => (
        <button key={it.label} onClick={() => { onClose(); it.onClick(); }}>
          <span style={{ color: it.color }}><Icon name={it.icon} size={26} /></span>{it.label}
        </button>
      ))}
    </div>, document.body);
}
