import { Fragment, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

// Küçük, güvenli (HTML üretmeyen) Markdown çizici: başlık, kalın/italik, kod, liste, tablo, alıntı, bağlantı.
const INLINE_SRC = /(`[^`\n]+`)|(\*\*(?:[^*\n]|\*(?!\*))+?\*\*|__[^_\n]+?__)|(~~[^~\n]+?~~)|(\[[^\]\n]+\]\((?:https?:\/\/)[^)\s]+\))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|(\*[^*\n]+?\*|(?<![\w])_[^_\n]+?_(?![\w]))/;

function inline(text: string, k = ""): ReactNode[] {
  const out: ReactNode[] = []; let last = 0, n = 0, m: RegExpExecArray | null;
  const INLINE = new RegExp(INLINE_SRC.source, "g"); // özyinelemede lastIndex paylaşılmasın
  while ((m = INLINE.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const s = m[0], key = k + n++;
    if (m[1]) out.push(<code key={key} className="md-ic">{s.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={key}>{inline(s.slice(2, -2), key)}</strong>);
    else if (m[3]) out.push(<del key={key}>{inline(s.slice(2, -2), key)}</del>);
    else if (m[4]) { const i = s.indexOf("]("); const url = s.slice(i + 2, -1); out.push(<a key={key} href={url} onClick={(e) => { e.preventDefault(); openUrl(url).catch(() => {}); }}>{inline(s.slice(1, i), key)}</a>); }
    else if (m[5]) out.push(<a key={key} href={s} onClick={(e) => { e.preventDefault(); openUrl(s).catch(() => {}); }}>{s}</a>);
    else out.push(<em key={key}>{inline(s.slice(1, -1), key)}</em>);
    last = m.index + s.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes("-");
const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: ReactNode[] = [];
  let i = 0, key = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const fence = l.match(/^\s*```(\w*)/);
    if (fence) {
      const code: string[] = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      i++;
      out.push(<pre key={key++} className="md-pre">{fence[1] && <span className="md-lang">{fence[1]}</span>}<code>{code.join("\n")}</code></pre>);
      continue;
    }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { const L = Math.min(h[1].length + 1, 5); const T = (`h${L}`) as "h2"; out.push(<T key={key++} className="md-h">{inline(h[2])}</T>); i++; continue; }
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(l)) { out.push(<hr key={key++} />); i++; continue; }
    if (/^\s*>/.test(l)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={key++}>{inline(q.join("\n"))}</blockquote>); continue;
    }
    if (isRow(l) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = cells(l); i += 2; const rows: string[][] = [];
      while (i < lines.length && isRow(lines[i])) rows.push(cells(lines[i++]));
      out.push(<div key={key++} className="md-tw"><table><thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{rows.map((r, a) => <tr key={a}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    const li = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      const items: { lvl: number; num: boolean; n: string; t: string }[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m) items.push({ lvl: Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2)), num: /\d/.test(m[2]), n: m[2].replace(/\D/g, ""), t: m[3] });
        else if (/^\s{2,}\S/.test(lines[i]) && items.length) items[items.length - 1].t += " " + lines[i].trim();
        else break;
        i++;
      }
      out.push(<div key={key++} className="md-list">{items.map((it, j) => <div key={j} className="md-li" style={{ paddingLeft: it.lvl * 18 }}><span>{it.num ? it.n + "." : "•"}</span><div>{inline(it.t)}</div></div>)}</div>);
      continue;
    }
    const p: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,6}\s|>|([-*+]|\d+[.)])\s)/.test(lines[i]) && !(isRow(lines[i]) && i + 1 < lines.length && isSep(lines[i + 1]))) p.push(lines[i++]);
    out.push(<p key={key++}>{p.map((t, j) => <Fragment key={j}>{j > 0 && <br />}{inline(t)}</Fragment>)}</p>);
  }
  return <div className="md">{out}</div>;
}

