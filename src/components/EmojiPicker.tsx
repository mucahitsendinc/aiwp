import { useEffect, useMemo, useRef, useState } from "react";
import { EMOJIS, GROUPS, pushRecent, recentEmoji, searchEmoji } from "../emoji";
import { tx } from "../i18n";

export function EmojiPicker({ onPick, onClose, autoFocus = true }: { onPick: (e: string) => void; onClose: () => void; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [recent, setRecent] = useState(recentEmoji());
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { if (autoFocus) input.current?.focus(); }, [autoFocus]);

  const hits = useMemo(() => (q.trim() ? searchEmoji(q, 120) : null), [q]);
  const pick = (e: string) => { pushRecent(e); setRecent(recentEmoji()); onPick(e); };
  const first = (g: number) => EMOJIS.find((x) => x.g === g)?.e || "";

  return (
    <div className="emojipicker" onMouseDown={(e) => e.stopPropagation()}>
      <div className="ep-search">
        <input ref={input} value={q} placeholder={tx("Emoji ara")} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } if (e.key === "Enter" && hits?.[0]) pick(hits[0].e); }} />
      </div>
      {!hits && (
        <div className="ep-tabs">
          {recent.length > 0 && <button title={tx("Son kullanılanlar")} onClick={() => scroller.current?.querySelector("#ep-recent")?.scrollIntoView()}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg></button>}
          {GROUPS.map((g) => <button key={g.id} title={g.name} onClick={() => scroller.current?.querySelector("#ep-g" + g.id)?.scrollIntoView()}>{first(g.id)}</button>)}
        </div>
      )}
      <div className="ep-scroll" ref={scroller}>
        {hits ? (
          hits.length ? <div className="ep-grid">{hits.map((x) => <button key={x.e} title={x.n} onClick={() => pick(x.e)}>{x.e}</button>)}</div>
            : <p className="ep-empty">{tx("Sonuç yok")}</p>
        ) : (
          <>
            {recent.length > 0 && (<><div className="ep-h" id="ep-recent">{tx("Son kullanılanlar")}</div><div className="ep-grid">{recent.map((e) => <button key={e} onClick={() => pick(e)}>{e}</button>)}</div></>)}
            {GROUPS.map((g) => (
              <div key={g.id}>
                <div className="ep-h" id={"ep-g" + g.id}>{g.name}</div>
                <div className="ep-grid">{EMOJIS.filter((x) => x.g === g.id).map((x) => <button key={x.e} title={x.n} onClick={() => pick(x.e)}>{x.e}</button>)}</div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
