/** Notifications and location sharing: this browser's end of the live link the phone also uses (/api/wake).
 *  Both are opt-in per browser and work while the app is open in a tab. Rules tested in test/alerts.test.ts. */
import { replyLocation } from "./api.ts";
import { labelledUrl } from "./client.ts";

export type Alert = "notify" | "locate";
const key = (a: Alert) => `terminus.web.${a}`;
export const wants = (a: Alert): boolean => localStorage.getItem(key(a)) === "1";

export const wakeUrl = (notify: boolean, locate: boolean): string | null =>
  notify || locate ? `/api/wake?client=web${locate ? "&location=1" : ""}` : null;

/** Hours in which scheduled results don't notify; the same hour twice is off, which is how it starts. Replies
 *  you asked for always show. */
export interface Quiet { from: number; to: number }
const QUIET = "terminus.web.quiet";
export const parseQuiet = (kept: string | null): Quiet => {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(kept ?? "");
  return m && Number(m[1]) < 24 && Number(m[2]) < 24 ? { from: Number(m[1]), to: Number(m[2]) } : { from: 0, to: 0 };
};
export const inQuiet = (hour: number, { from, to }: Quiet): boolean => (from <= to ? hour >= from && hour < to : hour >= from || hour < to);
export const quietHours = (): Quiet => parseQuiet(localStorage.getItem(QUIET));
export const setQuietHours = ({ from, to }: Quiet): void => localStorage.setItem(QUIET, `${from}-${to}`);

export interface ReplyDone { chatId: string; turnId: string; preview: string; failed: boolean }
export interface InboxPing { job: string; at: number }
export interface Notice { title: string; body: string; tag: string; hash: string }

export const replyNotice = (e: ReplyDone, title: string, hash: string): Notice => ({
  title: title || (e.failed ? "Reply failed" : "Reply ready"),
  body: e.failed ? "The reply failed." : e.preview || "Reply ready",
  // One per turn, so two open tabs show it once.
  tag: `done:${e.turnId}`, hash,
});

/** Why it can't be turned on, or "" once it is on. Must be called from a tap: the browser asks then. */
export async function turnOn(a: Alert): Promise<string> {
  if (!window.isSecureContext) return "Needs the HTTPS address.";
  if (a === "notify") {
    if (!("Notification" in window)) return "This browser can't show notifications.";
    if ((await Notification.requestPermission()) !== "granted") return "Notifications are blocked for this site in the browser.";
    await worker();
  } else {
    if (!navigator.geolocation) return "This browser can't share its location.";
    const refused = await new Promise<boolean>((done) => navigator.geolocation.getCurrentPosition(() => done(false), (e) => done(e.code === e.PERMISSION_DENIED), { timeout: 10_000, maximumAge: 60_000 }));
    if (refused) return "Location is blocked for this site in the browser.";
  }
  localStorage.setItem(key(a), "1");
  dispatchEvent(new Event("terminus-alerts"));
  return "";
}

export function turnOff(a: Alert): void {
  localStorage.removeItem(key(a));
  dispatchEvent(new Event("terminus-alerts"));
}

export const notifying = (): boolean => wants("notify") && "Notification" in window && Notification.permission === "granted";

let registration: Promise<ServiceWorkerRegistration | null> | undefined;
const worker = () => (registration ??= navigator.serviceWorker
  ? navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready, () => null)
  : Promise.resolve(null));

export async function show(n: Notice): Promise<void> {
  if (!notifying()) return;
  const options = { body: n.body, tag: n.tag, icon: "/icon.png", data: { hash: n.hash } };
  const service = await worker();
  if (service) return service.showNotification(n.title, options);
  const shown = new Notification(n.title, options);
  shown.onclick = () => { focus(); if (n.hash) location.hash = n.hash; shown.close(); };
}

function sendPosition(id: string): void {
  if (!wants("locate")) return;
  navigator.geolocation?.getCurrentPosition(
    (p) => void replyLocation({ id, lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: p.timestamp }).catch(() => {}),
    () => {},
    { timeout: 7000, maximumAge: 60_000 },
  );
}

/** Holds the link open while either setting is on. Returns the way to close it. */
export function listenForAlerts(on: { reply: (e: ReplyDone) => void; inbox: (e: InboxPing) => void }): () => void {
  let link: EventSource | null = null;
  let url: string | null = null;
  const sync = () => {
    const next = wakeUrl(wants("notify"), wants("locate"));
    if (next === url) return;
    link?.close();
    url = next;
    link = next ? new EventSource(labelledUrl(next)) : null;
    const heard = <T>(name: string, fn: (data: T) => void) => link?.addEventListener(name, (e) => {
      try { fn(JSON.parse((e as MessageEvent<string>).data) as T); } catch { /* a malformed event is dropped */ }
    });
    heard("done", on.reply);
    heard("inbox", on.inbox);
    heard<{ id: string }>("location", (e) => sendPosition(e.id));
  };
  const tapped = (e: MessageEvent) => { const hash = (e.data as { open?: unknown } | null)?.open; if (typeof hash === "string" && hash.startsWith("#/")) location.hash = hash; };
  navigator.serviceWorker?.addEventListener("message", tapped);
  navigator.serviceWorker?.startMessages();
  if (notifying()) void worker();
  addEventListener("terminus-alerts", sync);
  addEventListener("storage", sync);
  sync();
  return () => {
    link?.close();
    removeEventListener("terminus-alerts", sync);
    removeEventListener("storage", sync);
    navigator.serviceWorker?.removeEventListener("message", tapped);
  };
}
