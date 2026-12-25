import { useEffect, useRef, useState } from "react";
import { api, on } from "../api";
import { Icon } from "./Icon";
import { Avatar } from "./Avatar";
import { tx } from "../i18n";
import { playSound } from "../sounds";

type Ev = { kind: string; call_id?: string; from?: string; name?: string; video?: boolean; busy?: boolean; phase?: string; muted?: boolean; secs?: number; peer?: string; outgoing?: boolean; reason?: string };
type Call = { id: string; peer: string; name: string; phase: "incoming" | "calling" | "ringing" | "connecting" | "active"; muted: boolean; secs: number; outgoing: boolean; video?: boolean };

export function CallOverlay({ titleOf }: { titleOf: (jid: string) => string }) {
  const [call, setCall] = useState<Call | null>(null);
  const [note, setNote] = useState("");
  const ring = useRef(0);
  const ref = useRef<Call | null>(null); ref.current = call;

  // Zil sesi: gelen / giden aramada tekrarla
  useEffect(() => {
    clearInterval(ring.current);
    if (call && (call.phase === "incoming" || call.phase === "calling" || call.phase === "ringing")) {
      const f = () => playSound(call.phase === "incoming" ? "marimba" : "drop", 0.8);
      f(); ring.current = window.setInterval(f, call.phase === "incoming" ? 2200 : 3000);
    }
    return () => clearInterval(ring.current);
  }, [call?.phase, call?.id]); // eslint-disable-line

  useEffect(() => {
    const un = on<Ev>("wa://call", (e) => {
      if (e.kind === "incoming" && e.call_id) {
        if (e.busy || ref.current) { api.callReject(e.call_id).catch(() => {}); return; }
        setNote(""); setCall({ id: e.call_id, peer: e.from || "", name: e.name || titleOf(e.from || ""), phase: "incoming", muted: false, secs: 0, outgoing: false, video: e.video });
      } else if (e.kind === "state" && e.call_id) {
        setCall((c) => (c && c.id === e.call_id ? { ...c, phase: (e.phase as Call["phase"]) || c.phase, muted: !!e.muted, secs: e.secs || 0 } : c));
      } else if (e.kind === "ended") {
        if (ref.current && (!e.call_id || ref.current.id === e.call_id)) {
          setNote(e.reason === "unanswered" ? tx("Cevap verilmedi") : tx("Arama bitti")); setCall(null); setTimeout(() => setNote(""), 3000);
        }
      } else if (e.kind === "missed") setNote(tx("Cevapsız arama"));
    });
    const start = async (ev: Event) => {
      const chat = (ev as CustomEvent).detail.chat as string;
      if (ref.current) return;
      setNote(""); setCall({ id: "", peer: chat, name: titleOf(chat), phase: "calling", muted: false, secs: 0, outgoing: true });
      try { const id = await api.callStart(chat); setCall((c) => (c && c.outgoing ? { ...c, id } : c)); }
      catch (er) { setCall(null); setNote(String(er)); setTimeout(() => setNote(""), 5000); }
    };
    window.addEventListener("call-start", start);
    return () => { un.then((f) => f()); window.removeEventListener("call-start", start); };
  }, [titleOf]);

  if (!call && !note) return null;
  if (!call) return <div className="call-note">{note}</div>;
  const mm = String(Math.floor(call.secs / 60)).padStart(2, "0"), ss = String(call.secs % 60).padStart(2, "0");
  const status = call.phase === "incoming" ? (call.video ? tx("Görüntülü arama (yalnızca ses açılır)") : tx("Sesli arama")) : call.phase === "calling" ? tx("Aranıyor…") : call.phase === "ringing" ? tx("Çalıyor…") : call.phase === "connecting" ? tx("Bağlanıyor…") : `${mm}:${ss}`;
  return (
    <div className="call-card">
      <Avatar name={call.name} id={call.peer} size={72} />
      <div className="call-name">{call.name}</div>
      <div className="call-status">{status}</div>
      <div className="call-btns">
        {call.phase === "incoming" ? <>
          <button className="call-b red" title={tx("Reddet")} onClick={() => { api.callReject(call.id); setCall(null); }}><Icon name="phone" size={24} /></button>
          <button className="call-b green" title={tx("Kabul et")} onClick={async () => { try { await api.callAccept(call.id); setCall((c) => c && { ...c, phase: "connecting" }); } catch (er) { setCall(null); setNote(String(er)); setTimeout(() => setNote(""), 5000); } }}><Icon name="phone" size={24} /></button>
        </> : <>
          <button className={"call-b" + (call.muted ? " on" : "")} title={call.muted ? tx("Sesi aç") : tx("Sustur")} onClick={() => { api.callMute(call.id, !call.muted); setCall({ ...call, muted: !call.muted }); }}><Icon name="mic" size={22} /></button>
          <button className="call-b red" title={tx("Kapat")} onClick={() => { if (call.id) api.callHangup(call.id); setCall(null); }}><Icon name="phone" size={24} /></button>
        </>}
      </div>
    </div>
  );
}
