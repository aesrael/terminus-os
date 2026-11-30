import { sseParser } from "./sse.ts";
import { labelled } from "./client.ts";

/** The server pings every 20s; silence this long means the connection is dead, whatever the socket says. */
const STALL_MS = 75_000;

/** Keep one thread's live stream open until the returned function is called. Reconnects with backoff, asking
 *  only for replies newer than the last one applied. */
export function openStream(
  params: () => { chatId: string; sessionID: string; backend: string; since: number },
  onEvent: (event: string, data: string) => void,
  onUp: (up: boolean) => void,
): () => void {
  let closed = false;
  let ctl: AbortController | null = null;
  let wake: (() => void) | null = null;

  const run = async () => {
    let attempt = 0;
    while (!closed) {
      ctl = new AbortController();
      let stall = 0;
      const arm = () => {
        clearTimeout(stall);
        stall = window.setTimeout(() => ctl?.abort(), STALL_MS);
      };
      try {
        const p = params();
        const query = new URLSearchParams({ chatId: p.chatId, sessionID: p.sessionID, backend: p.backend, since: String(p.since) });
        arm();
        const res = await fetch(`/api/stream?${query}`, { credentials: "same-origin", signal: ctl.signal, headers: labelled({ Accept: "text/event-stream" }) });
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
        onUp(true);
        attempt = 0;
        const feed = sseParser((e, d) => { if (!closed) onEvent(e, d); });
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          arm();
          feed(value);
        }
      } catch {
        /* reconnect below */
      }
      clearTimeout(stall);
      if (closed) return;
      onUp(false);
      await new Promise<void>((resolve) => {
        wake = resolve;
        window.setTimeout(resolve, Math.min(15_000, 500 * 2 ** attempt++));
      });
    }
  };

  // A tab coming back from sleep holds a connection that may be long dead: replace it.
  const onVisible = () => {
    if (document.visibilityState !== "visible") return;
    ctl?.abort();
    wake?.();
  };
  document.addEventListener("visibilitychange", onVisible);
  void run();
  return () => {
    closed = true;
    document.removeEventListener("visibilitychange", onVisible);
    ctl?.abort();
    wake?.();
  };
}
