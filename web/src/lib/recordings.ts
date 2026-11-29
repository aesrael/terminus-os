/** The phone's recordings as the server holds them: Echo uploads in the gallery, named, grouped and timed as
 *  the app's own list does (ChunkAdapter.kt). Pure, tested in test/recordings.test.ts. */
export interface GalleryFile { u: string; s: number; t: number }
export interface Recording { name: string; href: string; bytes: number; day: string; startMin: number; label: string; at: number }
export interface Gallery { folders?: Record<string, GalleryFile[]>; retentionDays?: number }

/** `rec-<yyyy-mm-dd-hh-mm>-<index>[-label].m4a`, with the stamp the server may put in front. */
const NAME = /^(?:\d+-)?(rec-(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})-(\d{2})(?:-([^/]*?))?\.(?:m4a|aac|mp3|wav|ogg|opus))$/i;
/** A full recording slot: the index counts these from the session's start. */
const SLOT_MIN = 5;

/** Newest first. A file uploaded twice is listed once. */
export function recordingsOf(gallery: Gallery): Recording[] {
  const found = new Map<string, Recording>();
  for (const file of Object.values(gallery.folders ?? {}).flat()) {
    let path: string;
    let base: string;
    try {
      path = new URL(file.u, "http://x").pathname;
      base = decodeURIComponent(path.slice(path.lastIndexOf("/") + 1));
    } catch {
      continue;
    }
    const m = NAME.exec(base);
    if (!m || !path.startsWith("/terminus/")) continue;
    const [, name, day, hour, minute, index, label = ""] = m;
    const startMin = Number(hour) * 60 + Number(minute) + (Number(index) - 1) * SLOT_MIN;
    const old = found.get(name);
    if (!old || file.t > old.at) found.set(name, { name, href: path, bytes: file.s, day, startMin, label, at: file.t });
  }
  return [...found.values()].sort((a, b) => b.name.localeCompare(a.name));
}

export const byDay = (list: Recording[]): [string, Recording[]][] =>
  list.reduce<[string, Recording[]][]>((days, r) => {
    const last = days.at(-1);
    if (last?.[0] === r.day) last[1].push(r);
    else days.push([r.day, [r]]);
    return days;
  }, []);

export function dayLabel(day: string, now: number): string {
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const [y, m, d] = day.split("-").map(Number);
  const prefix = day === key(today) ? "Today" : day === key(yesterday) ? "Yesterday" : new Date(y, m - 1, d).toLocaleDateString("en-GB", { weekday: "short" });
  return `${prefix} · ${day}`;
}

const clock = (min: number): string => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const length = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export const size = (bytes: number): string => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Start alone until the length is known; short clips wear start and length, longer ones a range. */
export function slot(r: Recording, seconds?: number): string {
  if (!seconds) return clock(r.startMin);
  return seconds < 60 ? `${clock(r.startMin)} · ${length(seconds)}` : `${clock(r.startMin)} – ${clock(r.startMin + Math.floor(seconds / 60))}`;
}
