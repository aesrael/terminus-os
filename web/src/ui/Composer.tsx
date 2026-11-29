/** The phone's composer (activity_main.xml): ＋ sheet, command list, quotes, attachments, stop, and the
 *  waveform that dictates until there is something to send. */
import { useEffect, useRef, useState } from "preact/hooks";
import type { Command, OutFile } from "../lib/api.ts";
import { slashMatches, type Quote } from "../lib/chat.ts";
import { dictation, startDictation, stopDictation, watchDictation } from "../lib/dictate.ts";
import { chatMeta, saveChatMeta } from "../lib/store.ts";
import { Rows, Sheet } from "./Sheet.tsx";
import { Glyph } from "./Glyph.tsx";

const MAX_FILES = 3;
const MAX_BYTES = 5 * 1024 * 1024;

const toBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** Large photos are scaled to 1600px JPEG, as the Android app does. */
async function prepare(file: File): Promise<OutFile> {
  let blob: Blob = file;
  let name = file.name || "pasted";
  let mime = file.type || "application/octet-stream";
  if (/^image\/(jpeg|png|webp)$/.test(mime) && file.size > 1_500_000) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("resize failed"))), "image/jpeg", 0.8));
    name = name.replace(/\.\w+$/, "") + ".jpg";
    mime = "image/jpeg";
  }
  if (!blob.size || blob.size > MAX_BYTES) throw new Error(`${name} is empty or over 5 MB`);
  return { name, mime, dataBase64: await toBase64(blob) };
}

export function Composer(props: {
  chatId: string; busy: boolean; canAttach: boolean; commands: Command[]; commandsFor: string;
  quotes: Quote[]; onQuotes: (q: Quote[]) => void; onSlash: () => void; onGoal: () => void; goal: string;
  /** false keeps the draft (nothing was sent). */
  onSend: (text: string, files: OutFile[]) => boolean; onStop: () => void;
}) {
  const { chatId } = props;
  const [text, setText] = useState(() => chatMeta(chatId).draft ?? "");
  const [files, setFiles] = useState<OutFile[]>([]);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [voice, setVoice] = useState(dictation);
  const camera = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const desktop = matchMedia("(pointer: fine)").matches;
  const mine = voice.chatId === chatId;
  const recording = mine && voice.on;

  const write = (next: string) => { setText(next); saveChatMeta(chatId, { draft: next }); };
  useEffect(() => watchDictation((d) => { setVoice(d); if (d.chatId === chatId) setText(d.text); }), [chatId]);
  useEffect(() => { if (props.quotes.length) input.current?.focus(); }, [props.quotes.length]);

  const add = async (list: Iterable<File>) => {
    if (!props.canAttach) return;
    setError("");
    setReading(true);
    try {
      for (const f of list) {
        const out = await prepare(f);
        setFiles((cur) => (cur.length < MAX_FILES ? [...cur, out] : cur));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the file");
    } finally {
      setReading(false);
    }
  };

  const ready = !!text.trim() || files.length > 0 || props.quotes.length > 0;
  const send = async () => {
    if (reading || !ready) return;
    if (recording) await stopDictation();
    const said = (chatMeta(chatId).draft ?? text).trim();
    if (!props.onSend(said, files)) return;
    write("");
    setFiles([]);
    setError("");
  };

  const matches = slashMatches(text, props.commands);
  const complete = (name: string) => { write(`${name} `); input.current?.focus(); };
  const group = (label: string, list: Command[]) => list.length > 0 && (
    <>
      <li class="group">{label}</li>
      {list.map((c) => <li key={c.name}><button type="button" onClick={() => complete(c.name)}><b>{c.name}</b>{c.description && <span> · {c.description}</span>}</button></li>)}
    </>
  );
  const pick = (el: HTMLInputElement) => { void add([...(el.files ?? [])]).then(() => { el.value = ""; }); };

  return (
    <form
      class="composer"
      onSubmit={(e) => { e.preventDefault(); void send(); }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); void add(e.dataTransfer?.files ?? []); }}
    >
      {(error || (mine && voice.error)) && <div class="composer-error" role="alert">{error || voice.error}</div>}
      {voice.on && (
        <button type="button" class="rec-status" onClick={() => void stopDictation()}>
          <i aria-hidden="true">●</i> {mine ? "Listening" : `Listening for ${chatMeta(voice.chatId).title || "another chat"}`}, tap to stop
        </button>
      )}
      {matches.app.length + matches.backend.length > 0 && (
        <ul class="slash">{group("APP COMMANDS", matches.app)}{group(`${props.commandsFor.toUpperCase()} COMMANDS`, matches.backend)}</ul>
      )}
      {props.quotes.length > 0 && (
        <div class="quotes">
          {props.quotes.map((q, i) => (
            <div class="quote" key={q.excerpt}>
              <span>{q.excerpt}</span>
              <input type="text" placeholder="Add an optional comment…" aria-label="Comment on quote" value={q.comment} onInput={(e) => props.onQuotes(props.quotes.map((x, j) => (j === i ? { ...x, comment: e.currentTarget.value } : x)))} />
              <button type="button" aria-label="Remove quote" onClick={() => props.onQuotes(props.quotes.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
        </div>
      )}
      {files.map((f, i) => (
        <div class="preview" key={i}>
          {f.mime.startsWith("image/") && <img src={`data:${f.mime};base64,${f.dataBase64}`} alt="" />}
          <span>{f.name}</span>
          <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <div class="composer-row">
        <div class="composer-field">
          <button type="button" class="attach" aria-label="Attach photo or file" onClick={() => setAdding(true)}>＋</button>
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.currentTarget)} />
          <input ref={photos} type="file" accept="image/*" multiple hidden onChange={(e) => pick(e.currentTarget)} />
          <input ref={picker} type="file" multiple hidden onChange={(e) => pick(e.currentTarget)} />
          <textarea
            ref={input}
            rows={1}
            placeholder="Message (/ for commands)"
            aria-label="Message"
            value={text}
            readOnly={recording}
            onInput={(e) => { const next = e.currentTarget.value; if (next.startsWith("/")) props.onSlash(); write(next); }}
            onPaste={(e) => { const pasted = [...(e.clipboardData?.files ?? [])]; if (pasted.length) { e.preventDefault(); void add(pasted); } }}
            onKeyDown={(e) => { if (desktop && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } }}
          />
          {props.busy && <button type="button" class="stop" aria-label="Stop reply" onClick={props.onStop}><i /></button>}
        </div>
        <div class="composer-action">
          <button type="submit" class="send-round" aria-label="Send message" disabled={reading || !ready}>↑</button>
          {/* As on the phone: the waveform covers the arrow until there is something to send, dictating or not. */}
          {!ready && (
            <button type="button" class="mic" aria-label={voice.on ? "Stop dictating" : "Dictate a message"}
              onClick={() => void (voice.on ? stopDictation() : startDictation(chatId, text))}>
              <Glyph name="echo" />
            </button>
          )}
        </div>
      </div>
      {adding && (
        <Sheet title="Add to chat" onClose={() => setAdding(false)}>
          <Rows onClose={() => setAdding(false)} rows={[
            ...(props.canAttach && !desktop ? [{ label: "Camera", sub: "take a photo", icon: <Glyph name="camera" />, action: () => camera.current?.click() }] : []),
            ...(props.canAttach ? [
              { label: "Photos", sub: "from gallery", icon: <Glyph name="photo" />, action: () => photos.current?.click() },
              { label: "Files", sub: "any file", icon: <Glyph name="file" />, action: () => picker.current?.click() },
            ] : []),
            { label: "Set goal", sub: props.goal || "loop until done", icon: <Glyph name="goal" />, action: props.onGoal },
          ]} />
        </Sheet>
      )}
    </form>
  );
}
