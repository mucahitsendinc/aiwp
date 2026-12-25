import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Pause, Play } from "./Icon";

const BARS = 44;
const peaksCache = new Map<string, number[]>();

function seeded(id: string) {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) / 4294967296);
}

/** Sesi çözüp çubuk yüksekliklerini çıkarır; çözülemezse kimliğe bağlı sahte dalga üretir. */
async function computePeaks(url: string, id: string): Promise<number[]> {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const audio = await ctx.decodeAudioData(buf.slice(0));
    ctx.close();
    const ch = audio.getChannelData(0);
    const step = Math.floor(ch.length / BARS) || 1;
    const out: number[] = [];
    for (let i = 0; i < BARS; i++) {
      let max = 0;
      for (let j = i * step; j < Math.min(ch.length, (i + 1) * step); j += 8) max = Math.max(max, Math.abs(ch[j]));
      out.push(max);
    }
    const top = Math.max(...out, 0.0001);
    return out.map((v) => Math.max(0.12, Math.min(1, v / top)));
  } catch {
    const r = seeded(id);
    return Array.from({ length: BARS }, () => 0.15 + r() * 0.85);
  }
}

const fmt = (s: number) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");
const RATES = [1, 1.5, 2];
let current: HTMLAudioElement | null = null;

export function VoicePlayer({ src, id, ptt, fromMe, avatarJid, avatarName }: { src: string; id: string; ptt: boolean; fromMe: boolean; avatarJid: string; avatarName: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);
  const [rate, setRate] = useState(1);
  const [peaks, setPeaks] = useState<number[]>(() => peaksCache.get(id) || []);

  useEffect(() => {
    if (peaks.length) return;
    let live = true;
    computePeaks(src, id).then((p) => { peaksCache.set(id, p); if (live) setPeaks(p); });
    return () => { live = false; };
    // eslint-disable-next-line
  }, [src]);

  const bars = useMemo(() => (peaks.length ? peaks : Array.from({ length: BARS }, () => 0.2)), [peaks]);
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) { if (current && current !== a) current.pause(); current = a; a.play(); } else a.pause();
  };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audio.current;
    if (!a || !dur) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur;
  };
  const cycle = () => {
    const n = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    setRate(n);
    if (audio.current) audio.current.playbackRate = n;
  };
  const frac = dur ? cur / dur : 0;

  return (
    <div className={"voice" + (fromMe ? " out" : "")}>
      <audio ref={audio} src={src} preload="metadata"
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
        onDurationChange={(e) => setDur(e.currentTarget.duration)}
        onTimeUpdate={(e) => setCur(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setCur(0); }} />
      <button className="v-play" onClick={toggle}>{playing ? <Pause size={24} /> : <Play size={24} />}</button>
      <div className="v-mid">
        <div className="v-wave" onClick={seek}>
          {bars.map((h, i) => <span key={i} className={i / BARS < frac ? "on" : ""} style={{ height: `${h * 100}%` }} />)}
          <i className="v-knob" style={{ left: `${frac * 100}%` }} />
        </div>
        <div className="v-time">{fmt(playing || cur ? cur : dur)}</div>
      </div>
      {playing ? <button className="v-rate" onClick={cycle}>{rate}x</button> : ptt && (
        <div className="v-av"><Avatar name={avatarName} id={avatarJid} size={44} /><span className="v-mic"><Icon name="mic" size={13} fill /></span></div>
      )}
    </div>
  );
}
