export type ThemeDef = { id: string; name: string; desc: string; sw: { bg: string; panel: string; out: string; inn: string; accent: string; text: string }; font?: string };

export const THEMES: ThemeDef[] = [
  { id: "auto", name: "Sistem", desc: "Bilgisayarın açık/koyu ayarını izler", sw: { bg: "#0b141a", panel: "#111b21", out: "#005c4b", inn: "#202c33", accent: "#21c063", text: "#e9edef" } },
  { id: "dark", name: "Koyu", desc: "Klasik WhatsApp koyu", sw: { bg: "#0b141a", panel: "#111b21", out: "#005c4b", inn: "#202c33", accent: "#21c063", text: "#e9edef" } },
  { id: "light", name: "Açık", desc: "Klasik WhatsApp açık", sw: { bg: "#efeae2", panel: "#ffffff", out: "#d9fdd3", inn: "#ffffff", accent: "#00a884", text: "#111b21" } },
  { id: "minecraft", name: "Minecraft", desc: "Toprak, taş ve piksel yazı tipi", sw: { bg: "#3a281a", panel: "#2b2b2b", out: "#3f7a24", inn: "#4a4a4a", accent: "#7ec850", text: "#f4f4f4" }, font: "Pixelify, monospace" },
  { id: "cyberpunk", name: "Cyberpunk", desc: "Neon sarı, camgöbeği ve magenta", sw: { bg: "#0a0a14", panel: "#0d0d18", out: "#30290a", inn: "#12223a", accent: "#fcee0a", text: "#eaf6ff" }, font: "Rajdhani, sans-serif" },
  { id: "synthwave", name: "Synthwave", desc: "80'ler gün batımı ve ızgara", sw: { bg: "#2d1065", panel: "#1f0f3a", out: "#c2278f", inn: "#2e1560", accent: "#ff2e97", text: "#fdf3ff" } },
  { id: "matrix", name: "Matrix", desc: "Siyah ekran, yeşil terminal", sw: { bg: "#000000", panel: "#010a03", out: "#03260f", inn: "#021208", accent: "#00ff41", text: "#b6ffc8" }, font: "JBMono, monospace" },
  { id: "nord", name: "Nord", desc: "Sakin kuzey mavisi", sw: { bg: "#2e3440", panel: "#333a47", out: "#4c6a8c", inn: "#3b4252", accent: "#88c0d0", text: "#eceff4" } },
  { id: "dracula", name: "Dracula", desc: "Mor ve pembe, geliştirici klasiği", sw: { bg: "#282a36", panel: "#2b2d3a", out: "#5b4a8a", inn: "#383b4d", accent: "#bd93f9", text: "#f8f8f2" } },
  { id: "ocean", name: "Okyanus", desc: "Derin deniz, parlayan camgöbeği", sw: { bg: "#062b3f", panel: "#08324a", out: "#0a7f8f", inn: "#0d4764", accent: "#2ee6d6", text: "#e6fbff" } },
  { id: "forest", name: "Orman", desc: "Koyu yeşil, doğal tonlar", sw: { bg: "#13201a", panel: "#172a20", out: "#2f5d34", inn: "#1f3a2b", accent: "#a5d86a", text: "#eaf5e6" } },
  { id: "amber", name: "Retro Amber", desc: "Eski CRT monitör, kehribar yazı", sw: { bg: "#100a03", panel: "#140d04", out: "#2e1d05", inn: "#1a1105", accent: "#ffb000", text: "#ffcf70" }, font: "JBMono, monospace" },
  { id: "gameboy", name: "Game Boy", desc: "4 tonluk yeşil piksel ekran", sw: { bg: "#9bbc0f", panel: "#8bac0f", out: "#c4dc5a", inn: "#8bac0f", accent: "#0f380f", text: "#0f380f" }, font: "Pixelify, monospace" },
  { id: "space", name: "Uzay", desc: "Yıldızlı gökyüzü, mor-mavi tonlar", sw: { bg: "#070817", panel: "#0a0c1d", out: "#2b3590", inn: "#14183a", accent: "#9aa7ff", text: "#e8ecff" } },
  { id: "coffee", name: "Kahve", desc: "Açık, sıcak sepya kâğıt", sw: { bg: "#f4ead8", panel: "#fbf5e9", out: "#e7cba0", inn: "#fffaf0", accent: "#a8642b", text: "#3b2a1a" } },
  { id: "sakura", name: "Sakura", desc: "Açık, pastel pembe", sw: { bg: "#fff4f7", panel: "#fffafb", out: "#ffd3e0", inn: "#ffffff", accent: "#e0537f", text: "#4a2a37" } },
];

const KEY = "aiwp.theme";
export const getTheme = () => localStorage.getItem(KEY) || "auto";
export function applyTheme(id: string) {
  const root = document.documentElement;
  if (!id || id === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", id);
  localStorage.setItem(KEY, id);
}
