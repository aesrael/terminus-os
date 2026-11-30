/** A thread drawn exactly as on the phone: the server renders the rows with the Android app's own code and
 *  they are shown in a frame with the page's own styles and scripts (public/phone-bridge.js). */
import { useEffect, useRef, useState } from "preact/hooks";
import type { Page } from "../lib/page.ts";
import { labelled } from "../lib/client.ts";
import { loadChat, saveChat } from "../lib/saved.ts";
import { isDark } from "../lib/theme.ts";

interface Frame extends Window {
  __web?: { show: (html: string, waiting: string[], hold?: boolean) => void; echo: (turn: string, text: string) => void; liveWorkers: () => string[]; toBottom: () => void; reading: (key: string | null) => void };
  __wk?: (id: string, html: string | null, status: string) => void;
}

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Long chats go gzipped: on a slow uplink the upload is most of the wait (about a quarter the size). */
async function packed(text: string): Promise<{ body: BodyInit; gzip: boolean }> {
  if (text.length < 16_000 || typeof CompressionStream === "undefined") return { body: text, gzip: false };
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    return { body: await new Response(stream).arrayBuffer(), gzip: true };
  } catch {
    return { body: text, gzip: false };
  }
}

async function render<T>(request: object): Promise<T> {
  const { body, gzip } = await packed(JSON.stringify(request));
  const res = await fetch("/api/render", {
    method: "POST", credentials: "same-origin",
    headers: labelled({ "Content-Type": "application/json", ...(gzip ? { "Content-Encoding": "gzip" } : {}) }),
    body, signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/** threadSkeleton in activity_main.xml: two sent bubbles and the lines of the replies. */
const Skeleton = () => (
  <div class="skeleton" role="status" aria-label="Loading chat">
    {["me a", "l1", "l2", "l3", "me b", "l4", "l5"].map((c) => <i key={c} class={c} />)}
  </div>
);

/** `page` is null while the chat is still loading: the frame warms up meanwhile, behind the placeholder
 *  bars, which stay until the first draw. */
export function PhoneThread(props: { page: Page | null; cacheKey?: string; chatId: string; model?: string; onLink: (url: URL, replyText: string, key: string) => void; reading?: string | null; onQuote?: (text: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(0);
  const [theme, setTheme] = useState(isDark);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [away, setAway] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [selection, setSelection] = useState("");
  const link = useRef(props.onLink);
  link.current = props.onLink;
  const win = () => frame.current?.contentWindow as Frame | null | undefined;

  useEffect(() => {
    const changed = () => { setReady(0); setTheme(isDark()); top.current = ""; };
    const message = (e: MessageEvent) => {
      if (e.source !== win() || e.origin !== location.origin) return;
      if (typeof e.data?.away === "boolean") return setAway(e.data.away);
      if (typeof e.data?.selection === "string") return setSelection(e.data.selection);
      if (typeof e.data?.terminus !== "string") return;
      try { link.current(new URL(e.data.terminus), String(e.data.text ?? ""), String(e.data.key ?? "")); } catch { /* not a link */ }
    };
    addEventListener("terminus-theme", changed);
    addEventListener("message", message);
    return () => { removeEventListener("terminus-theme", changed); removeEventListener("message", message); };
  }, []);

  useEffect(() => { win()?.__web?.reading(props.reading ?? null); }, [props.reading, ready, drawn]);

  // The page last drawn for this chat shows as soon as the frame is up, unless a fresh draw gets there first.
  const fresh = useRef(false);
  useEffect(() => {
    fresh.current = false;
    if (!ready || !props.cacheKey) return;
    let gone = false;
    void loadChat(props.cacheKey).then((saved) => {
      const w = win()?.__web;
      if (gone || fresh.current || !w || !saved?.html || saved.dark !== theme) return;
      w.show(saved.html, []);
      setDrawn(true);
    });
    return () => { gone = true; };
  }, [ready]);

  /** The settled page waiting to be kept: written once the draws pause, not on each one. */
  const keeping = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keep = (html: string) => {
    const key = props.cacheKey;
    if (!key) return;
    clearTimeout(keeping.current);
    keeping.current = setTimeout(() => void saveChat(key, { html, dark: theme }), 1000);
  };

  // One render in flight; while it is, only the newest state waits for the next one.
  const job = useRef<{ key: string; body: object; first: string; rows: string[]; waiting: string[]; open: boolean } | null>(null);
  /** The top row of the page now drawn: found lower down in the next one, older rows were put above it. */
  const top = useRef("");
  const busy = useRef(false);
  const request = {
    op: "thread", tz: zone, dark: theme, chatId: props.chatId, model: props.model ?? "",
    messages: props.page?.messages, progress: props.page?.progress, hidden: props.page?.hidden ?? 0,
  };
  const key = JSON.stringify([request, props.page?.waiting, ready, retry]);

  // A message just sent shows at once; the server's drawing of it replaces this copy when it comes back.
  useEffect(() => {
    const w = win()?.__web;
    if (!ready || !drawn || !props.page || !w?.echo) return;
    const last = props.page.messages.filter((m) => m.role === "user" && m.turnId).at(-1);
    if (!last || Date.now() - last.ts > 10_000) return;
    w.echo(last.turnId!, last.text);
  }, [key, drawn]);

  useEffect(() => {
    if (!ready || !props.page) return;
    const rows = props.page.messages.map((m) => JSON.stringify([m.role, m.ts, m.turnId ?? "", m.text.slice(0, 200)]));
    job.current = { key, body: request, first: rows[0] ?? "", rows, waiting: props.page.waiting, open: props.page.messages.some((m) => m.settled === false) };
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      while (job.current) {
        const next = job.current;
        job.current = null;
        try {
          const { html } = await render<{ html: string }>(next.body);
          fresh.current = true;
          win()?.__web?.show(html, next.waiting, next.rows.indexOf(top.current) > 0);
          if (win()?.__web) { top.current = next.first; setDrawn(true); }
          if (!next.waiting.length && !next.open) keep(html);
          setError("");
        } catch (e) {
          setError((e as Error).message);
        }
        await new Promise((r) => setTimeout(r, 120));
      }
      busy.current = false;
    })();
  }, [key]);

  // Delegate worker cards that are still running: fetch their transcript and let the card show it.
  useEffect(() => {
    if (!ready) return;
    const finished = new Set<string>();
    let working = false;
    const tick = async () => {
      const w = win();
      if (working || document.visibilityState !== "visible" || !w?.__web) return;
      working = true;
      for (const id of w.__web.liveWorkers()) {
        if (!id || finished.has(id)) continue;
        try {
          const res = await fetch(`/api/delegate/${encodeURIComponent(id)}`, { credentials: "same-origin", headers: labelled() });
          if (res.status === 404) { finished.add(id); w.__wk?.(id, null, "Ended"); continue; }
          if (!res.ok) continue;
          const transcript = (await res.json()) as { status?: string };
          const card = await render<{ html: string; status: string }>({ op: "worker", transcript });
          w.__wk?.(id, card.html, card.status);
          if (transcript.status === "done" || transcript.status === "failed") finished.add(id);
        } catch { /* try again next tick */ }
      }
      working = false;
    };
    const timer = setInterval(() => void tick(), 2000);
    return () => clearInterval(timer);
  }, [ready]);

  return (
    <div class="phone-thread">
      <iframe key={String(theme)} ref={frame} src="/api/render/frame" title="Conversation" onLoad={() => { setAway(false); setSelection(""); setDrawn(false); setReady((n) => n + 1); }} />
      {!drawn && !error && <Skeleton />}
      {away && <button type="button" class="jump" aria-label="Jump to latest" onClick={() => win()?.__web?.toBottom()}>↓</button>}
      {selection && props.onQuote && (
        <button type="button" class="quote-selection" onClick={() => { props.onQuote!(selection); setSelection(""); win()?.getSelection()?.removeAllRanges(); }}>❝ Quote</button>
      )}
      {error && <div class="render-error" role="alert">Couldn't draw this chat: {error} <button type="button" onClick={() => setRetry(retry + 1)}>Retry</button></div>}
    </div>
  );
}
