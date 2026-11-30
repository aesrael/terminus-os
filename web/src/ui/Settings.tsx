/** The gear's sheet, as the phone's settings (sheet_defaults.xml, MainSettings.kt): sections that fold,
 *  each with a one-line summary. Phone-only settings (voice send word, sounds, hotkeys) are left out. */
import { useEffect, useState } from "preact/hooks";
import * as api from "../lib/api.ts";
import { activeLine } from "../lib/client.ts";
import { notifying, quietHours, setQuietHours, turnOff, turnOn, wants, type Alert, type Quiet } from "../lib/alerts.ts";
import { compactChoices, compactLabel, defaultsPatch, keepChoices, keepLabel, keepsLess } from "../lib/settings.ts";
import { setThemePref, themePref, type ThemePref } from "../lib/theme.ts";
import { Sheet } from "./Sheet.tsx";

const THEMES: ThemePref[] = ["system", "light", "dark"];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const clock = (h: number) => `${String(h).padStart(2, "0")}:00`;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function Settings({ backends, onSaved, onLogout, onClose }: {
  backends: api.Backend[]; onSaved: (backend: string) => void; onLogout: () => void; onClose: () => void;
}) {
  const [saved, setSaved] = useState<api.Defaults | null>(null);
  const [backend, setBackend] = useState("");
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [prompt, setPrompt] = useState("");
  const [models, setModels] = useState<api.Model[]>([]);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [theme, setTheme] = useState(themePref);
  const [link, setLink] = useState("");
  const [on, setOn] = useState(() => ({ notify: notifying(), locate: wants("locate") }));
  const [refused, setRefused] = useState("");
  const [quiet, setQuiet] = useState(quietHours);
  const hush = (q: Quiet) => { setQuietHours(q); setQuiet(q); };

  const toggle = async (a: Alert, want: boolean) => {
    setRefused("");
    setOn((o) => ({ ...o, [a]: want }));
    if (!want) return turnOff(a);
    const why = await turnOn(a);
    if (why) { setRefused(why); setOn((o) => ({ ...o, [a]: false })); }
  };

  const load = () => {
    setNote(null);
    api.defaults().then(
      (d) => { setSaved(d); setBackend(d.defaultBackend); setPicks({}); setPrompt(d.systemPrompt); },
      (e: Error) => setNote({ text: `Couldn't load settings: ${e.message}`, bad: true }),
    );
  };
  useEffect(load, []);
  useEffect(() => {
    if (!backend) return;
    let gone = false;
    setModels([]);
    api.models(backend).then((m) => { if (!gone) setModels(m); }, () => {});
    return () => { gone = true; };
  }, [backend]);

  const model = picks[backend] ?? saved?.defaultModels[backend] ?? "";
  const usable = models.filter((m) => !m.deprecated || m.id === model);
  const fallback = backend === "opencode" ? (saved?.serverDefault ? `Default (${saved.serverDefault})` : "Server default") : "Backend default";
  const patch = saved && defaultsPatch(saved, { backend, models: picks, prompt });
  const label = (id: string) => backends.find((b) => b.id === id)?.label ?? id;

  const save = async () => {
    if (!patch) return;
    setBusy(true);
    setNote(null);
    try {
      const next = await api.saveDefaults(patch);
      setSaved((d) => d && { ...d, defaultBackend: next.defaultBackend, defaultModels: next.defaultModels, systemPrompt: next.systemPrompt });
      setPicks({});
      setPrompt(next.systemPrompt);
      setNote({ text: next.validated === false ? "Saved. The model couldn't be checked." : "Saved ✓" });
      onSaved(next.defaultBackend);
    } catch (e) {
      setNote({ text: (e as Error).message, bad: true });
    }
    setBusy(false);
  };

  // Applies at once, as on the phone.
  const compact = async (at: number) => {
    const was = saved!.compactAt;
    setSaved((d) => d && { ...d, compactAt: at });
    try {
      await api.saveDefaults({ compactAt: at });
      setNote({ text: "Saved ✓" });
    } catch (e) {
      setSaved((d) => d && { ...d, compactAt: was });
      setNote({ text: (e as Error).message, bad: true });
    }
  };

  // Applies at once too; a shorter period asks first, since what it deletes is gone.
  const keep = async (days: number) => {
    const was = saved!.artifactDays!;
    setSaved((d) => d && { ...d, artifactDays: days });
    try {
      await api.saveDefaults({ artifactDays: days });
      setNote({ text: "Saved ✓" });
    } catch (e) {
      setSaved((d) => d && { ...d, artifactDays: was });
      setNote({ text: (e as Error).message, bad: true });
    }
  };
  const pickKeep = (box: HTMLSelectElement) => {
    const was = saved!.artifactDays!;
    const days = Number(box.value);
    if (keepsLess(was, days) && !window.confirm(`Delete files older than ${days} days? They can't be recovered.`)) { box.value = String(was); return; }
    void keep(days);
  };

  const test = () => {
    setLink("Testing…");
    api.backends().then(() => setLink("Connected ✓"), (e: Error) => setLink(`Can't connect: ${e.message}`));
  };

  return (
    <Sheet title="Settings" onClose={onClose}>
      <div class="settings-body">
        <details open>
          <summary><span aria-hidden="true">💬</span><b>Chat</b><small>{saved ? `${label(backend)} · ${model || "default model"}` : "…"}</small></summary>
          {saved ? (
            <div>
              <label class="set-row"><span>Backend<small>Applies to new chats</small></span>
                <select value={backend} onChange={(e) => { setBackend(e.currentTarget.value); setNote(null); }}>
                  {backends.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                </select>
              </label>
              <label class="set-row"><span>Default model</span>
                <select key={`${backend}:${usable.length}`} value={model} onChange={(e) => { setPicks({ ...picks, [backend]: e.currentTarget.value }); setNote(null); }}>
                  <option value="">{fallback}</option>
                  {model && !usable.some((m) => m.id === model) && <option value={model}>{model}</option>}
                  {usable.map((m) => <option key={m.id} value={m.id}>{m.label ?? m.name ?? m.id}</option>)}
                </select>
              </label>
              <label class="set-row"><span>Auto-compact{saved.compactAt === 0 && <small>Each backend keeps its own behaviour</small>}</span>
                <select value={String(saved.compactAt)} onChange={(e) => void compact(Number(e.currentTarget.value))}>
                  {compactChoices(saved.compactAt).map((n) => <option key={n} value={String(n)}>{compactLabel(n)}</option>)}
                </select>
              </label>
              <details class="set-prompt">
                <summary><span>Extra instructions</span><small>{prompt ? `${prompt.length} chars` : "none"}</small></summary>
                <textarea rows={6} aria-label="Extra instructions" value={prompt} onInput={(e) => { setPrompt(e.currentTarget.value); setNote(null); }} />
              </details>
              <button type="button" class="primary" disabled={busy || !patch} onClick={() => void save()}>{busy ? "Saving…" : "Save changes"}</button>
            </div>
          ) : note?.bad ? <div><button type="button" class="primary" onClick={load}>Try again</button></div> : <div class="muted">Loading…</div>}
        </details>
        {note && <p class={note.bad ? "error" : "muted"} role="status">{note.text}</p>}
        <details>
          <summary><span aria-hidden="true">🔔</span><b>Notifications &amp; location</b><small>{on.notify ? (on.locate ? "both on" : "notifications on") : on.locate ? "location on" : "off"}</small></summary>
          <div>
            <label class="set-row"><span>Notifications<small>Replies and scheduled results while this app is open.</small></span>
              <input type="checkbox" checked={on.notify} onChange={(e) => void toggle("notify", e.currentTarget.checked)} />
            </label>
            <label class="set-row"><span>Quiet hours<small>Scheduled results don't notify in these hours. Replies still do.</small></span>
              <input type="checkbox" checked={quiet.from !== quiet.to} onChange={(e) => hush(e.currentTarget.checked ? { from: 22, to: 7 } : { from: 0, to: 0 })} />
            </label>
            {quiet.from !== quiet.to && (["from", "to"] as const).map((end) => (
              <label class="set-row" key={end}><span>{end === "from" ? "From" : "Until"}</span>
                <select value={String(quiet[end])} onChange={(e) => hush({ ...quiet, [end]: Number(e.currentTarget.value) })}>
                  {HOURS.filter((h) => h !== quiet[end === "from" ? "to" : "from"]).map((h) => <option key={h} value={String(h)}>{clock(h)}</option>)}
                </select>
              </label>
            ))}
            <label class="set-row"><span>Share location<small>Answers a chat that asks where you are when your phone can't.</small></span>
              <input type="checkbox" checked={on.locate} onChange={(e) => void toggle("locate", e.currentTarget.checked)} />
            </label>
            {refused && <p class="error" role="alert">{refused}</p>}
          </div>
        </details>
        {saved?.artifactDays !== undefined && (
          <details>
            <summary><span aria-hidden="true">🗂</span><b>Files</b><small>{saved.artifactDays ? `Kept ${keepLabel(saved.artifactDays)}` : "Never deleted"}</small></summary>
            <div>
              <label class="set-row"><span>Delete artifacts after<small>Gallery files, recordings and chat attachments, on every device</small></span>
                <select value={String(saved.artifactDays)} onChange={(e) => pickKeep(e.currentTarget)}>
                  {keepChoices(saved.artifactDays).map((n) => <option key={n} value={String(n)}>{keepLabel(n)}</option>)}
                </select>
              </label>
            </div>
          </details>
        )}
        <details>
          <summary><span aria-hidden="true">🎨</span><b>Appearance</b><small>{cap(theme)}</small></summary>
          <div class="effort" role="group" aria-label="Theme">
            {THEMES.map((t) => <button type="button" key={t} class={theme === t ? "on" : ""} aria-pressed={theme === t ? "true" : "false"} onClick={() => { setThemePref(t); setTheme(t); }}>{cap(t)}</button>)}
          </div>
        </details>
        <details>
          <summary><span aria-hidden="true">🔌</span><b>Connection</b><small>{location.host}</small></summary>
          <div>
            {!!saved?.activeSessions?.length && <p class="muted">Active now: {activeLine(saved.activeSessions)}</p>}
            <button type="button" class="set-action" onClick={test}>Test connection</button>
            {link && <p class="muted" role="status">{link}</p>}
            <button type="button" class="set-action danger" onClick={() => { onClose(); onLogout(); }}>Log out</button>
          </div>
        </details>
      </div>
    </Sheet>
  );
}
