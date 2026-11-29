/** The phone's bottom sheet (sheet_simple_menu.xml); a centred card on wide screens. */
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

export interface Row { label: string; sub?: string; icon?: ComponentChildren; checked?: boolean; danger?: boolean; action?: () => void }

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div class="sheet-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Rows to pick from; picking one closes the sheet. A row without an action only informs. */
export function Rows({ rows, onClose }: { rows: Row[]; onClose: () => void }) {
  return (
    <ul>
      {rows.map((r) => {
        const body = <>{r.icon}<span><b>{r.label}</b>{r.sub && <small>{r.sub}</small>}</span>{r.checked && <i>✓</i>}</>;
        return (
          <li key={r.label}>
            {r.action ? <button type="button" class={r.danger ? "danger" : ""} onClick={() => { onClose(); r.action!(); }}>{body}</button> : <div>{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/** One line of text, and optionally a switch beside the button. */
export function Ask({ initial = "", placeholder, button, toggle, onSubmit }: {
  initial?: string; placeholder: string; button: string; toggle?: string; onSubmit: (text: string, on: boolean) => void;
}) {
  const [text, setText] = useState(initial);
  const [on, setOn] = useState(true);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) onSubmit(text.trim(), on); }}>
      <input type="text" value={text} placeholder={placeholder} aria-label={placeholder} autofocus onInput={(e) => setText(e.currentTarget.value)} />
      {toggle && <label><input type="checkbox" checked={on} onChange={(e) => setOn(e.currentTarget.checked)} /> {toggle}</label>}
      <button type="submit" class="primary" disabled={!text.trim()}>{button}</button>
    </form>
  );
}
