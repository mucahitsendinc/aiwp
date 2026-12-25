// Yapılacaklar (to-do): sohbetlerden eklenir, yerelde (localStorage) tutulur.
export type Todo = { id: string; chat: string; msgId: string; text: string; from: string; created: number; done: boolean; doneAt?: number };
const K = "aiwp.todos";
export function loadTodos(): Todo[] { try { return JSON.parse(localStorage.getItem(K) || "[]"); } catch { return []; } }
function save(l: Todo[]) { localStorage.setItem(K, JSON.stringify(l)); window.dispatchEvent(new CustomEvent("todos-changed")); }
export const openCount = () => loadTodos().filter((t) => !t.done).length;
/** Aynı mesajdan aynı metin iki kez eklenmez. Eklendiyse true. */
export function addTodo(t: { chat: string; msgId?: string; text: string; from?: string }): boolean {
  const l = loadTodos(); const text = t.text.trim(); if (!text) return false;
  if (l.some((x) => x.chat === t.chat && x.msgId === (t.msgId || "") && x.text === text && !x.done)) return false;
  l.unshift({ id: Math.random().toString(36).slice(2, 10), chat: t.chat, msgId: t.msgId || "", text, from: t.from || "", created: Date.now(), done: false });
  save(l); return true;
}
export function toggleTodo(id: string) { save(loadTodos().map((x) => x.id === id ? { ...x, done: !x.done, doneAt: !x.done ? Date.now() : undefined } : x)); }
export function removeTodo(id: string) { save(loadTodos().filter((x) => x.id !== id)); }
export function editTodo(id: string, text: string) { save(loadTodos().map((x) => x.id === id ? { ...x, text } : x)); }
export function clearDone() { save(loadTodos().filter((x) => !x.done)); }
