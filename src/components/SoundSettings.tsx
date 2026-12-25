import { getNotif, setNotif } from "../notify";
import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Icon, Play } from "./Icon";
import { api } from "../api";
import { tx } from "../i18n";
import { BUILTIN, loadSnd, saveSnd, playSound, type SndCfg } from "../sounds";

export function SoundOptions({ cfg }: { cfg: SndCfg }) {
  return <>
    <optgroup label={tx("Dahili")}>{BUILTIN.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</optgroup>
    {cfg.custom.length > 0 && <optgroup label={tx("Özel")}>{cfg.custom.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
  </>;
}

export function SoundSettings() {
  const [c, setC] = useState<SndCfg>(loadSnd());
  const [err, setErr] = useState("");
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const up = (p: Partial<SndCfg>) => { const n = { ...c, ...p }; setC(n); saveSnd(n); };
  const addFile = async () => {
    setErr("");
    try {
      const f = await open({ multiple: false, filters: [{ name: tx("Ses dosyası"), extensions: ["mp3", "wav", "ogg", "m4a", "aac", "opus"] }] });
      if (!f || Array.isArray(f)) return;
      if (c.custom.length >= 12) { setErr(tx("En fazla 12 özel ses")); return; }
      const data = await api.readDataUrl(f);
      if (data.length > 900_000) { setErr(tx("Dosya çok büyük (en fazla ~600 KB, kısa bir bildirim sesi seç)")); return; }
      const name = f.split(/[\\/]/).pop()!.replace(/\.\w+$/, "").slice(0, 28);
      const id = "c" + Math.random().toString(36).slice(2, 8);
      up({ custom: [...c.custom, { id, name, data }] }); playSound(id);
    } catch (e) { setErr(String(e)); }
  };
  const del = (id: string) => {
    const chats = Object.fromEntries(Object.entries(c.chats).filter(([, v]) => v !== id));
    up({ custom: c.custom.filter((x) => x.id !== id), def: c.def === id ? "pop" : c.def, remind: c.remind === id ? "bell" : c.remind, chats });
  };
  return (
    <div className="snd">
      <h3>{tx("Bildirim sesleri")}</h3>
      <label className="snd-row"><span>{tx("Gelen mesajda ses çal")}</span><input type="checkbox" checked={c.on} onChange={(e) => up({ on: e.target.checked })} /></label>
      <label className="snd-row"><span>{tx("Gruplarda da çal")}</span><input type="checkbox" checked={c.groups} onChange={(e) => up({ groups: e.target.checked })} /></label>
      <div className="snd-row"><span>{tx("Varsayılan ses")}</span>
        <span className="snd-pick"><select value={c.def} onChange={(e) => { up({ def: e.target.value }); playSound(e.target.value); }}><SoundOptions cfg={c} /></select>
          <button className="icon" title={tx("Dinle")} onClick={() => playSound(c.def)}><Play size={16} /></button></span></div>
      <div className="snd-row"><span>{tx("Hatırlatıcı sesi")}</span>
        <span className="snd-pick"><select value={c.remind} onChange={(e) => { up({ remind: e.target.value }); playSound(e.target.value); }}><SoundOptions cfg={c} /></select>
          <button className="icon" title={tx("Dinle")} onClick={() => playSound(c.remind)}><Play size={16} /></button></span></div>
      <div className="snd-row"><span>{tx("Ses seviyesi")}</span>
        <input type="range" min={0.1} max={1} step={0.05} value={c.vol} onChange={(e) => { up({ vol: +e.target.value }); clearTimeout(timer.current); timer.current = window.setTimeout(() => playSound(c.def, +e.target.value), 250); }} /></div>
      <label className="snd-row"><span>{tx("Uygulama arka plandayken masaüstü bildirimi göster")}</span><input type="checkbox" defaultChecked={getNotif().on} onChange={(e) => setNotif({ on: e.target.checked })} /></label>
      <label className="snd-row"><span>{tx("Bildirimde mesaj metnini göster")}</span><input type="checkbox" defaultChecked={getNotif().preview} onChange={(e) => setNotif({ preview: e.target.checked })} /></label>
      <label className="snd-row"><span>{tx("Gelen sesli mesajları otomatik yazıya çevir")}</span><input type="checkbox" checked={localStorage.getItem("aiwp.sttauto") === "1"} onChange={(e) => { localStorage.setItem("aiwp.sttauto", e.target.checked ? "1" : "0"); setC({ ...c }); }} /></label>
      <p className="muted small">{tx("Whisper gerekir: ses klonu kurulumu (yerel) ya da OpenAI sağlayıcısı. Tek tek çevirmek için sesli mesajın altındaki 'Yazıya çevir' düğmesi yeter.")}</p>
      <div className="snd-list">
        {c.custom.map((x) => (
          <div key={x.id} className="snd-item"><Icon name="mic" size={15} /><span>{x.name}</span>
            <button className="icon" title={tx("Dinle")} onClick={() => playSound(x.id)}><Play size={15} /></button>
            <button className="icon" title={tx("Sil")} onClick={() => del(x.id)}><Icon name="trash" size={15} /></button></div>
        ))}
        <button className="snd-add" onClick={addFile}><Icon name="plus" size={16} /> {tx("Özel ses yükle")}</button>
        {err && <p className="ip-err">{err}</p>}
        <p className="muted small">{tx("Bir kişiye ya da gruba özel ses için: sohbeti aç → üstteki ada tıkla → Bildirim sesi. 'Kapalı' seçersen o sohbet sessiz kalır.")}</p>
      </div>
    </div>
  );
}
