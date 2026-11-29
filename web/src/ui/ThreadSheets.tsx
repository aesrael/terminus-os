/** The sheets behind the thread header: model, context, files, goal, continue-in (MainContext.kt,
 *  MainModels.kt, MainAttachments.kt, MainContinue.kt, MainGoals.kt). */
import { useEffect, useState } from "preact/hooks";
import * as api from "../lib/api.ts";
import { contextRows, type ChatFile, ringOf } from "../lib/chat.ts";
import { AgentMark } from "./list/Controls.tsx";
import { Rows, Sheet } from "./Sheet.tsx";

export function Ring({ info, onClick }: { info: api.ContextInfo | null; onClick: () => void }) {
  const r = ringOf(info);
  const at = (f: number, radius: number) => `${16 + Math.cos((f - 0.25) * 2 * Math.PI) * radius} ${16 + Math.sin((f - 0.25) * 2 * Math.PI) * radius}`;
  return (
    <button type="button" class={`ring ${r.tone}`} aria-label="Context usage" title="Context usage" onClick={onClick}>
      <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
        <circle class="track" cx="16" cy="16" r="13" />
        {r.used > 0 && <circle class="used" cx="16" cy="16" r="13" pathLength="100" stroke-dasharray={`${Math.max(r.used * 100, 3.4)} 100`} transform="rotate(-90 16 16)" />}
        {r.ceiling !== null && <path class="ceiling" d={`M${at(r.ceiling, 11)}L${at(r.ceiling, 14.5)}`} />}
        <text x="16" y="19">{r.label}</text>
      </svg>
    </button>
  );
}

export function ContextSheet({ chatId, model, onClose }: { chatId: string; model: string; onClose: () => void }) {
  const [info, setInfo] = useState<api.ContextInfo | null | undefined>(undefined);
  useEffect(() => { api.context(chatId, model, true).then(setInfo, () => setInfo(null)); }, []);
  return (
    <Sheet title="Context" onClose={onClose}>
      {info === undefined ? <p class="muted">Loading…</p> : <Rows onClose={onClose} rows={contextRows(info)} />}
    </Sheet>
  );
}

export function ModelSheet(props: {
  models: api.Model[]; picked: string; lastRan: string; fallback: string; backend: string; effort: string | null;
  /** Offered while a chat is new: once it has a session its backend is fixed. */
  backends: api.Backend[] | null;
  onBackend: (id: string) => void; onPick: (model: string) => void; onEffort: (effort: string) => void; onClose: () => void;
}) {
  const [find, setFind] = useState("");
  const name = (m: api.Model) => m.label ?? m.name ?? m.id;
  const shown = props.models.filter((m) => !m.deprecated && `${m.id} ${name(m)}`.toLowerCase().includes(find.trim().toLowerCase()));
  // With nothing picked here the chat keeps the model it last ran on, so that is the one ticked.
  const current = props.picked || shown.find((m) => props.lastRan.includes(m.id))?.id || "";
  // Claude resumes a session on its last model unless told, so its default is sent by name.
  const byName = props.backend === "claude" && !!props.fallback;
  return (
    <Sheet title="Model" onClose={props.onClose}>
      {props.backends && (
        <div class="pick-backend" role="group" aria-label="Backend">
          {props.backends.map((b) => (
            <button type="button" key={b.id} class={b.id === props.backend ? "on" : ""} aria-pressed={b.id === props.backend ? "true" : "false"} onClick={() => props.onBackend(b.id)}><AgentMark id={b.id} />{b.shortLabel ?? b.label}</button>
          ))}
        </div>
      )}
      {props.effort !== null && (
        <div class="effort" role="group" aria-label="Reasoning effort">
          {["", "low", "medium", "high"].map((e) => <button type="button" key={e} class={props.effort === e ? "on" : ""} aria-pressed={props.effort === e ? "true" : "false"} onClick={() => props.onEffort(e)}>{e || "default"}</button>)}
        </div>
      )}
      {props.models.length > 8 && <input type="search" placeholder="Filter models" aria-label="Filter models" value={find} onInput={(e) => setFind(e.currentTarget.value)} />}
      <Rows onClose={props.onClose} rows={[
        { label: "Default", sub: props.fallback || "the backend's own", checked: !current, action: () => props.onPick(byName ? props.fallback : "") },
        ...shown.map((m) => ({ label: name(m), sub: m.id === name(m) ? undefined : m.id, checked: current === m.id, action: () => props.onPick(m.id) })),
      ]} />
    </Sheet>
  );
}

export function FilesSheet({ files, onClose }: { files: ChatFile[]; onClose: () => void }) {
  const image = /\.(png|jpe?g|gif|webp|avif)$/i;
  return (
    <Sheet title={`Attachments (${files.length})`} onClose={onClose}>
      <ul class="files">
        {files.map((f) => (
          <li key={f.href}><a href={f.href} target="_blank" rel="noopener noreferrer">
            {image.test(f.href) ? <img src={f.href} alt="" loading="lazy" /> : <i aria-hidden="true">📄</i>}
            <span>{f.name}</span>
          </a></li>
        ))}
      </ul>
    </Sheet>
  );
}

export function ContinueSheet({ backends, onGo, onClose }: { backends: api.Backend[]; onGo: (ids: string[]) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <Sheet title="Continue in…" onClose={onClose}>
      <ul>
        {backends.map((b) => {
          const on = picked.includes(b.id);
          return (
            <li key={b.id}><button type="button" aria-pressed={on ? "true" : "false"} onClick={() => setPicked(on ? picked.filter((p) => p !== b.id) : [...picked, b.id])}>
              <AgentMark id={b.id} /><span><b>{b.label}</b></span>{on && <i>✓</i>}
            </button></li>
          );
        })}
      </ul>
      <button type="button" class="primary" disabled={!picked.length} onClick={() => { onClose(); onGo(picked); }}>
        {picked.length > 1 ? `Continue in ${picked.length} chats` : "Continue"}
      </button>
    </Sheet>
  );
}
