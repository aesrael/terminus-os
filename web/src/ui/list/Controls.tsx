/** Beside the tabs, as on the phone: which backend's chats show, and their order. */
import { useState } from "preact/hooks";
import { AGENTS } from "./agents.ts";

export type Sort = "newest" | "activity" | "name";
export const SORTS: [Sort, string, string][] = [["newest", "↓ newest", ""], ["activity", "⚡ activity", "unread first"], ["name", "A–Z name", ""]];

export function AgentMark({ id }: { id: string }) {
  const a = AGENTS[id];
  if (!a) return <span aria-hidden="true">◎</span>;
  return <svg viewBox={a.box} width="20" height="20" aria-hidden="true">{a.paths.map((p) => <path key={p.d} d={p.d} fill={p.fill} fill-rule={p.evenodd ? "evenodd" : undefined} />)}</svg>;
}

export function Controls(props: {
  scope: string; backends: { id: string; label: string }[]; onScope: (id: string) => void; sort: Sort; onSort: (s: Sort) => void;
}) {
  const [open, setOpen] = useState<"" | "scope" | "sort">("");
  const current = props.backends.find((b) => b.id === props.scope)?.label ?? "All backends";
  return (
    <span class="list-controls">
      <button type="button" class="scope" aria-label={`Backend: ${current}`} title={current} aria-expanded={open === "scope"} onClick={() => setOpen(open === "scope" ? "" : "scope")}><AgentMark id={props.scope} /></button>
      <button type="button" class="sort" aria-label="Sort chats" title="Sort chats" aria-expanded={open === "sort"} onClick={() => setOpen(open === "sort" ? "" : "sort")}>⇅</button>
      {open && (
        <div class="controls-menu" role="menu" onClick={() => setOpen("")}>
          {open === "scope"
            ? [...props.backends, { id: "all", label: "All backends" }].map((b) => (
              <button type="button" role="menuitemradio" aria-checked={b.id === props.scope} key={b.id} onClick={() => props.onScope(b.id)}>{b.label}</button>))
            : SORTS.map(([id, label, sub]) => (
              <button type="button" role="menuitemradio" aria-checked={id === props.sort} key={id} onClick={() => props.onSort(id)}>{label}{sub && <small>{sub}</small>}</button>))}
        </div>
      )}
    </span>
  );
}
