import { useEffect, useState } from "react";
import { api, fileUrl, type AiConfig, type Provider } from "../api";
import { useAiRunner } from "../ai";
import { Icon } from "./Icon";
import { THEMES, applyTheme, getTheme } from "../themes";
import { on } from "../api";

const PRESETS: { label: string; p: Omit<Provider, "id"> }[] = [
  { label: "OpenAI", p: { name: "OpenAI", kind: "openai", base_url: "https://api.openai.com/v1", api_key: "", model: "gpt-4o-mini", command: "" } },
  { label: "DeepSeek", p: { name: "DeepSeek", kind: "openai", base_url: "https://api.deepseek.com/v1", api_key: "", model: "deepseek-chat", command: "" } },
  { label: "Yerel (Ollama)", p: { name: "Ollama", kind: "openai", base_url: "http://localhost:11434/v1", api_key: "", model: "llama3.1", command: "" } },
  { label: "Yerel (LM Studio)", p: { name: "LM Studio", kind: "openai", base_url: "http://localhost:1234/v1", api_key: "", model: "local-model", command: "" } },
  { label: "Kendi gateway'im", p: { name: "Gateway", kind: "openai", base_url: "http://localhost:8080/v1", api_key: "", model: "", command: "" } },
  { label: "Claude API", p: { name: "Claude", kind: "anthropic", base_url: "", api_key: "", model: "claude-sonnet-5-6", command: "" } },
  { label: "Özel komut (CLI)", p: { name: "CLI", kind: "cli", base_url: "", api_key: "", model: "", command: "claude -p" } },
];

export function Settings({ config, onChange, onClose, onLogout }: { config: AiConfig; onChange: (c: AiConfig) => void; onClose: () => void; onLogout: () => void }) {
  const [cfg, setCfg] = useState<AiConfig>(config);
  const [sel, setSel] = useState(config.active || config.providers[0]?.id || "");
  const [test, setTest] = useState("");
  const [sync, setSync] = useState("");
  const [detected, setDetected] = useState<Provider[]>([]);
  const run = useAiRunner();
  const [tts, setTts] = useState({ installed: false, voice: false, installing: false, voice_path: "" });
  const [testText, setTestText] = useState("Hello! This is my own voice, speaking English.");
  const [testLang, setTestLang] = useState("İngilizce");
  const [testBusy, setTestBusy] = useState("");
  const [bust, setBust] = useState(0);
  const [testUrl, setTestUrl] = useState("");
  const [ttsLog, setTtsLog] = useState<string[]>([]);
  const [recVoice, setRecVoice] = useState(0);
  const refreshTts = () => api.ttsStatus().then(setTts).catch(() => {});
  useEffect(() => {
    refreshTts();
    const a = on<string>("tts://log", (l) => setTtsLog((p) => [...p.slice(-60), l]));
    const b = on<boolean>("tts://done", () => refreshTts());
    return () => { a.then((f) => f()); b.then((f) => f()); };
  }, []);
  const recordVoice = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream); const chunks: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop()); setRecVoice(0);
        const buf = new Uint8Array(await new Blob(chunks, { type: mr.mimeType }).arrayBuffer());
        try { const p = await api.saveTemp("voice-sample." + (mr.mimeType.includes("ogg") ? "ogg" : mr.mimeType.includes("webm") ? "weba" : "m4a"), Array.from(buf)); await api.ttsSetVoice(p); setBust(Date.now()); refreshTts(); } catch (e) { setTtsLog((l) => [...l, "✖ " + e]); }
      };
      mr.start(); let s = 0; setRecVoice(1);
      const t = setInterval(() => { s++; setRecVoice(s + 1); if (s >= 30 || mr.state === "inactive") { clearInterval(t); if (mr.state !== "inactive") mr.stop(); } }, 1000);
      (window as unknown as { __vstop?: () => void }).__vstop = () => { clearInterval(t); if (mr.state !== "inactive") mr.stop(); };
    } catch (e) { setTtsLog((l) => [...l, "✖ Mikrofon: " + e]); }
  };
  const [theme, setTheme] = useState(getTheme());

  useEffect(() => { api.aiDetectCli().then(setDetected); }, []);
  const save = (c: AiConfig) => { setCfg(c); onChange(c); api.aiSetConfig(c); };
  const cur = cfg.providers.find((p) => p.id === sel);
  const upd = (patch: Partial<Provider>) => save({ ...cfg, providers: cfg.providers.map((p) => (p.id === sel ? { ...p, ...patch } : p)) });
  const add = (p: Omit<Provider, "id"> & { id?: string }) => {
    const id = p.id || crypto.randomUUID();
    save({ providers: [...cfg.providers.filter((x) => x.id !== id), { ...p, id }], active: cfg.active || id });
    setSel(id);
  };
  const remove = () => { const providers = cfg.providers.filter((p) => p.id !== sel); save({ providers, active: cfg.active === sel ? providers[0]?.id || "" : cfg.active }); setSel(providers[0]?.id || ""); };
  const runTest = async () => {
    setTest("Deneniyor…");
    try { const r = await run([{ role: "user", content: "Sadece 'tamam' yaz." }], { providerId: sel }); setTest("Çalışıyor: " + r.trim().slice(0, 80)); } catch (e) { setTest("Hata: " + e); }
  };

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <header><h2>Ayarlar</h2><button className="icon" onClick={onClose}><Icon name="x" size={20} /></button></header>
        <h3>Görünüm</h3>
        <div className="themes">
          {THEMES.map((t) => (
            <button key={t.id} className={"theme" + (theme === t.id ? " on" : "")} onClick={() => { setTheme(t.id); applyTheme(t.id); }}>
              <div className="th-prev" style={{ background: t.sw.bg, fontFamily: t.font }}>
                <div className="th-side" style={{ background: t.sw.panel }}><i style={{ background: t.sw.accent }} /><i style={{ background: t.sw.inn }} /><i style={{ background: t.sw.inn }} /></div>
                <div className="th-chat"><span style={{ background: t.sw.inn, color: t.sw.text }}>Selam</span><span className="o" style={{ background: t.sw.out, color: t.sw.text }}>Merhaba!</span></div>
              </div>
              <b>{t.name}</b><small>{t.desc}</small>
            </button>
          ))}
        </div>
        <h3>Ses klonu: kendi sesinle yabancı dilde konuş</h3>
        <p className="muted">Çeviri modundayken sesli mesaj kaydettiğinde ses yazıya çevrilir, seçilen dile çevrilir ve <b>senin sesinle</b> okunup gönderilir. Her şey bilgisayarında çalışır (XTTS + Whisper); yaklaşık 4–5 GB indirir.</p>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button disabled={tts.installing || tts.installed} onClick={() => { setTtsLog([]); setTts({ ...tts, installing: true }); api.ttsInstall().catch((e) => setTtsLog((l) => [...l, "✖ " + e])).finally(refreshTts); }}>{tts.installed ? "Kurulu ✓" : tts.installing ? "Kuruluyor…" : "1) Kur (≈4–5 GB)"}</button>
          <span className="testres">{tts.installed ? "" : "Python ve ffmpeg gerekir; eksikse otomatik kurmayı dener. İlk kurulum 10–20 dk sürebilir."}</span>
        </div>
        {tts.installed && (
          <div className="voicebox">
            <b>2) Sesini eğit</b>
            <p className="muted">Sessiz bir yerde, doğal tonunla aşağıdaki metni oku (en az ~20 sn). Ne kadar net olursa klon o kadar benzer olur.</p>
            <blockquote className="vtext">“Merhaba, ben günlük işlerimi telefonumdan değil bilgisayardan takip etmeyi seviyorum. Sabahları önce haberlere bakarım, sonra çayımı alıp günün planını yaparım. Bazen arkadaşlarımla uzun uzun sohbet ederim; bazen de sadece kısa mesajlarla idare ederim. Bu kayıt benim sesimi öğrenmek için kullanılacak, o yüzden rahat ve doğal konuşuyorum.”</blockquote>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <button disabled={recVoice > 0} onClick={recordVoice}>{recVoice > 0 ? `● Kaydediliyor ${recVoice} sn` : tts.voice ? "Yeniden kaydet" : "Kaydı başlat"}</button>
              {recVoice > 0 && <button onClick={() => (window as unknown as { __vstop?: () => void }).__vstop?.()}>Bitir</button>}
              {tts.voice && recVoice === 0 && <span className="testres">Ses örneği kayıtlı ✓</span>}
            </div>
            {recVoice > 0 && <div className="vbar"><i style={{ width: Math.min(100, (recVoice / 25) * 100) + "%" }} /></div>}
            {tts.voice && recVoice === 0 && (
              <>
                <div className="row"><span className="muted">Kayıt:</span><audio controls src={fileUrl(tts.voice_path) + "?t=" + bust} style={{ height: 34, flex: 1 }} /></div>
                <b style={{ marginTop: 10 }}>3) Klonu dene</b>
                <div className="row"><select value={testLang} onChange={(e) => setTestLang(e.target.value)}>{["İngilizce", "Almanca", "Fransızca", "İspanyolca", "İtalyanca", "Rusça", "Arapça", "Çince", "Japonca", "Korece", "Portekizce", "Hollandaca", "Lehçe"].map((l) => <option key={l}>{l}</option>)}</select></div>
                <textarea rows={2} value={testText} onChange={(e) => setTestText(e.target.value)} placeholder="Seslendirilecek metin (seçtiğin dilde yaz)" />
                <div className="row">
                  <button disabled={!!testBusy || !testText.trim()} onClick={async () => { setTestBusy("Seslendiriliyor… (ilk seferde ses motoru yüklenir, ~30 sn)"); setTestUrl(""); try { const p = await api.ttsSpeak(testText, testLang); setTestUrl(fileUrl(p)); } catch (e) { setTestBusy("Hata: " + e); return; } setTestBusy(""); }}>Sesimle seslendir</button>
                  <span className="testres">{testBusy}</span>
                </div>
                {testUrl && <audio controls autoPlay src={testUrl} style={{ width: "100%", height: 36 }} />}
              </>
            )}
          </div>
        )}
        {ttsLog.length > 0 && <pre className="ttslog">{ttsLog.slice(-14).join("\n")}</pre>}
        <h3>Yapay zekâ sağlayıcıları</h3>
        <p className="muted">OpenAI, DeepSeek, yerel LLM gateway, Claude API ya da bilgisayarındaki Claude Code / Codex'i bağla. Etkin olan AI panelinde kullanılır.</p>
        <div className="presets">
          {PRESETS.map((x) => <button key={x.label} onClick={() => add(x.p)}>+ {x.label}</button>)}
          {detected.filter((d) => !cfg.providers.some((p) => p.id === d.id)).map((d) => <button key={d.id} className="detected" onClick={() => add(d)}>+ {d.name} (bulundu)</button>)}
        </div>
        <div className="provlist">
          {cfg.providers.map((p) => (
            <div key={p.id} className={"prov" + (p.id === sel ? " on" : "")} onClick={() => setSel(p.id)}>
              <input type="radio" checked={cfg.active === p.id} onChange={() => save({ ...cfg, active: p.id })} title="Etkin yap" />
              <span>{p.name}</span><small>{p.kind === "cli" ? p.command : p.model}</small>
            </div>
          ))}
        </div>
        {cur && (
          <div className="form">
            <label>Ad<input value={cur.name} onChange={(e) => upd({ name: e.target.value })} /></label>
            {cur.kind !== "cli" ? (
              <>
                <label>Adres (Base URL)<input value={cur.base_url} placeholder={cur.kind === "anthropic" ? "https://api.anthropic.com" : "https://…/v1"} onChange={(e) => upd({ base_url: e.target.value })} /></label>
                <label>API anahtarı<input type="password" value={cur.api_key} placeholder="yerel gateway için boş bırakılabilir" onChange={(e) => upd({ api_key: e.target.value })} /></label>
                <label>Model<input value={cur.model} onChange={(e) => upd({ model: e.target.value })} /></label>
              </>
            ) : (
              <label>Komut<input value={cur.command} onChange={(e) => upd({ command: e.target.value })} />
                <small className="muted">İstem standart girdiden verilir. Örn: <code>claude -p</code>, <code>codex exec -</code></small></label>
            )}
            <div className="row"><button onClick={runTest}>Bağlantıyı dene</button><button className="danger" onClick={remove}>Sil</button><span className="testres">{test}</span></div>
          </div>
        )}
        <h3>Senkron</h3>
        <p className="muted">Rehberdeki kişi adları, etiketler, favoriler ve favori çıkartmalar telefondan yeniden çekilir.</p>
        <button onClick={async () => { setSync("Senkronlanıyor…"); try { const ok = await api.resync(); setSync(ok ? "Tamamlandı" : "Kısmen tamamlandı, biraz sonra tekrar dene"); } catch (e) { setSync("Hata: " + e); } }}>Telefondan yeniden senkronla</button> <button onClick={async () => { setSync("İstek gönderildi…"); try { await api.requestHistory(); setSync("Telefon geçmişi göndermeye başlayacak; birkaç dakika sürebilir"); } catch (e) { setSync("Hata: " + e); } }}>Geçmişi yeniden iste</button> <span className="testres">{sync}</span>
        <h3>Hesap</h3>
        <button className="danger" onClick={() => { if (confirm("WhatsApp oturumu kapatılsın mı? Yeniden QR okutman gerekir.")) onLogout(); }}>Oturumu kapat</button>
      </div>
    </div>
  );
}
