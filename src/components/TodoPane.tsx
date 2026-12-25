import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { Avatar } from "./Avatar";
import { tx } from "../i18n";
import { loadTodos, toggleTodo, removeTodo, clearDone, addTodo, type Todo } from "../todos";

type Props = { titleOf: (jid: string) => string; onOpen: (chat: string, msgId: string) => void };

export function TodoPane({ titleOf, onOpen }: Props) {
  const [list, setList] = useState<Todo[]>(loadTodos());
  const [tab, setTab] = useState<"open" | "done">("open");
  const [draft, setDraft] = useState("");
  useEffect(() => { const f = () => setList(loadTodos()); window.addEventListener("todos-changed", f); return () => window.removeEventListener("todos-changed", f); }, []);
  const open = list.filter((t) => !t.done), done = list.filter((t) => t.done);
  const shown = tab === "open" ? open : done;
  const ago = (ts: number) => { const d = Math.floor((Date.now() - ts) / 60000); return d < 1 ? tx("şimdi") : d < 60 ? tx("{0} dk önce", d) : d < 1440 ? tx("{0} sa önce", Math.floor(d / 60)) : tx("{0} gün önce", Math.floor(d / 1440)); };
  return (
    <aside className="sidebar updates">
      <header data-tauri-drag-region>
        <h2 data-tauri-drag-region>{tx("Yapılacaklar")}</h2>
        <div className="hbtns">{done.length > 0 && <button className="icon" title={tx("Tamamlananları temizle")} onClick={clearDone}><Icon name="trash" size={19} /></button>}</div>
      </header>
      <form className="todo-add" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { addTodo({ chat: "", text: draft }); setDraft(""); } }}>
        <input placeholder={tx("Yeni görev ekle…")} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="icon" type="submit" disabled={!draft.trim()}><Icon name="plus" size={20} /></button>
      </form>
      <div className="todo-tabs">
        <button className={tab === "open" ? "on" : ""} onClick={() => setTab("open")}>{tx("Açık görevler")}{open.length > 0 && <i>{open.length}</i>}</button>
        <button className={tab === "done" ? "on" : ""} onClick={() => setTab("done")}>{tx("Tamamlanan")}{done.length > 0 && <i>{done.length}</i>}</button>
      </div>
      <div className="chatlist todo-list">
        {shown.length === 0 && <p className="muted up-empty">{tab === "open" ? tx("Açık görev yok. AI izleme açıkken sana yönelik işler yakalanır; sohbette 'Yapılacaklara ekle' ile de ekleyebilirsin.") : tx("Tamamlanan görev yok.")}</p>}
        {shown.map((t) => (
          <div key={t.id} className={"todo" + (t.done ? " done" : "")}>
            <button className="todo-chk" onClick={() => toggleTodo(t.id)} title={t.done ? tx("Geri al") : tx("Tamamla")}>{t.done && <Icon name="check" size={14} />}</button>
            <div className="todo-body" onClick={() => t.chat && onOpen(t.chat, t.msgId)} style={{ cursor: t.chat ? "pointer" : "default" }}>
              <div className="todo-text">{t.text}</div>
              <small>{t.chat ? <><Avatar name={titleOf(t.chat)} id={t.chat} size={16} /> {titleOf(t.chat)}{t.from && !t.chat.endsWith("@s.whatsapp.net") ? ` · ${t.from}` : ""} · </> : null}{ago(t.created)}</small>
            </div>
            <button className="icon todo-del" title={tx("Sil")} onClick={() => removeTodo(t.id)}><Icon name="x" size={16} /></button>
          </div>
        ))}
      </div>
    </aside>
  );
}
