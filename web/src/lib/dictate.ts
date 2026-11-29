/** Dictation into a chat's draft, as the phone's mic does. One at a time, and it belongs to the page rather
 *  than the composer, so it carries on while you look at another chat. */
import { ApiError, listen, type ListenEvent } from "./api.ts";
import { randomId, saveChatMeta } from "./store.ts";

/** Stop by itself after this long without hearing words. */
const SILENCE_MS = 5 * 60_000;
const POST_MS = 250;

export interface Dictation { chatId: string; text: string; on: boolean; error: string }
let state: Dictation = { chatId: "", text: "", on: false, error: "" };
const listeners = new Set<(d: Dictation) => void>();
let finish: (() => Promise<void>) | null = null;

export const dictation = (): Dictation => state;
export function watchDictation(fn: (d: Dictation) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const set = (patch: Partial<Dictation>): void => {
  state = { ...state, ...patch };
  for (const fn of listeners) fn(state);
};

const join = (...parts: string[]): string => parts.map((p) => p.trim()).filter(Boolean).join(" ");

/** Pure: finished utterances accumulate; the one still being heard is replaced as it grows. */
export function hear(heard: { done: string; partial: string }, events: ListenEvent[]): { done: string; partial: string } {
  return events.reduce((h, e) => (e.type === "final" ? { done: join(h.done, e.text), partial: "" } : { done: h.done, partial: e.text }), heard);
}

export async function startDictation(chatId: string, base: string): Promise<void> {
  if (finish) await finish();
  set({ chatId, text: base, on: false, error: "" });
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return set({ error: "Voice needs the HTTPS address." });
  let stream: MediaStream | undefined;
  let audio: AudioContext | undefined;
  const release = () => { stream?.getTracks().forEach((t) => t.stop()); void audio?.close().catch(() => undefined); };
  const chunks: ArrayBuffer[] = [];
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    audio = new AudioContext();
    void audio.resume().catch(() => undefined);
    await audio.audioWorklet.addModule("/pcm-worklet.js");
    const node = new AudioWorkletNode(audio, "pcm", { numberOfOutputs: 0 });
    node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => chunks.push(e.data);
    audio.createMediaStreamSource(stream).connect(node);
  } catch (e) {
    release();
    return set({ error: e instanceof DOMException && e.name === "NotAllowedError" ? "Allow the microphone to dictate." : "Couldn't open the microphone." });
  }

  const id = randomId();
  let heard = { done: "", partial: "" };
  let heardAt = Date.now();
  let running = true;
  const apply = (events: ListenEvent[]) => {
    if (!events.some((e) => e.text.trim())) return;
    heardAt = Date.now();
    heard = hear(heard, events);
    const text = join(base, heard.done, heard.partial);
    saveChatMeta(chatId, { draft: text });
    set({ text });
  };
  // Posts go one at a time so the audio arrives in order.
  const loop = (async () => {
    while (running) {
      await new Promise((r) => setTimeout(r, POST_MS));
      if (!running) break;
      try {
        apply(await listen(id, new Blob(chunks.splice(0))));
      } catch (e) {
        running = false;
        set({ error: e instanceof ApiError && e.status === 503 ? "Voice isn't set up on the host." : "Dictation lost the server." });
      }
      if (Date.now() - heardAt > SILENCE_MS) running = false;
    }
    release();
    try { apply(await listen(id, new Blob(chunks.splice(0)), true)); } catch { /* the words so far are kept */ }
    finish = null;
    set({ on: false });
  })();
  finish = () => { running = false; return loop; };
  set({ on: true });
}

export const stopDictation = (): Promise<void> => finish?.() ?? Promise.resolve();
