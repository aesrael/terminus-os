import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./paths.js";

const TAIL_BYTES = 64 * 1024;
const WIDE_TAIL_BYTES = 2 * 1024 * 1024;
const cache = new Map<string, { mtime: number; size: number; preview?: string }>();

/** Keep previews readable and bounded for compact session lists. */
export function cleanSessionPreview(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  let text = value
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, " ")
    .replace(/\[Delivered in this chat by a scheduled[^\]]*\][\s\S]*?(?:\[end of delivered context\]|$)/gi, " ")
    .replace(/(^|\n)\[\d{2} [A-Za-z]{3,4},? \d{2}:\d{2}\] /g, "$1")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}(?:[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/^\s*>+\s?/gm, "")
    .replace(/\*+|~~|__/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return undefined;
  if (text.length > 140) text = `${text.slice(0, 137).trimEnd()}…`;
  return text || undefined;
}

/** Read only the last 64 KB and extract the newest assistant text, falling back to user text. */
export function readSessionPreview(file: string, knownStat?: { mtime: number; size: number }): string | undefined {
  let mtime: number;
  let size: number;
  if (knownStat) ({ mtime, size } = knownStat);
  else try { const st = statSync(file); mtime = st.mtimeMs; size = st.size; } catch { cache.delete(file); return undefined; }
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime && hit.size === size) return hit.preview;
  // A long tool run (or a read image) can push the last words out of the first tail: look further back once.
  let preview = lastLine(file, size, TAIL_BYTES);
  if (preview === undefined && size > TAIL_BYTES) preview = lastLine(file, size, WIDE_TAIL_BYTES);
  cache.set(file, { mtime, size, preview });
  return preview;
}

function lastLine(file: string, size: number, tail: number): string | undefined {
  let raw = "";
  try {
    const fd = openSync(file, "r");
    try {
      const length = Math.min(tail, size);
      const buf = Buffer.alloc(length);
      const n = readSync(fd, buf, 0, length, Math.max(0, size - length));
      raw = buf.toString("utf8", 0, n);
    } finally { closeSync(fd); }
  } catch { return undefined; }
  const rows: Array<{ role: string; text: string }> = [];
  for (const line of raw.split("\n")) {
    try {
      const row = JSON.parse(line) as Record<string, unknown>;
      const message = (row.message && typeof row.message === "object" ? row.message : {}) as Record<string, unknown>;
      const role = typeof row.type === "string" ? row.type : typeof message.role === "string" ? message.role : "";
      if (role !== "assistant" && role !== "user") continue;
      if (row.isMeta === true || row.isSidechain === true || row.type === "system") continue;
      const content = message.content ?? row.content;
      const text = typeof content === "string" ? content : Array.isArray(content)
        ? content.map((part) => part && typeof part === "object" && (part as Record<string, unknown>).type === "text" ? String((part as Record<string, unknown>).text ?? "") : "").join(" ")
        : "";
      if (text.trim() && !/^<(?:command-|local-command-)/.test(text.trim())) rows.push({ role, text });
    } catch { /* incomplete/truncated JSONL line */ }
  }
  return cleanSessionPreview([...rows].reverse().find((r) => r.role === "assistant")?.text ?? [...rows].reverse().find((r) => r.role === "user")?.text);
}

const IMAGE_TAIL = 1024 * 1024;
const thumbs = new Map<string, { stamp: string; thumb?: string }>();
const ATTACHED = /artifacts\/chat-attach\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+\.(?:jpe?g|png|webp|gif))/gi;

/** The newest picture attached to a chat, as the phone's list tile shows it: a gallery path, or undefined once
 *  the gallery has pruned the file. Looks at the last 1 MB of the transcript. */
export function readSessionThumb(file: string, artifacts: string = join(repoRoot(), "artifacts")): string | undefined {
  let size: number;
  let stamp: string;
  try { const st = statSync(file); size = st.size; stamp = `${st.mtimeMs}:${st.size}`; } catch { thumbs.delete(file); return undefined; }
  let hit = thumbs.get(file);
  if (!hit || hit.stamp !== stamp) {
    let found: string | undefined;
    try {
      const fd = openSync(file, "r");
      try {
        const buf = Buffer.alloc(Math.min(IMAGE_TAIL, size));
        const n = readSync(fd, buf, 0, buf.length, size - buf.length);
        const last = [...buf.toString("utf8", 0, n).matchAll(ATTACHED)].at(-1);
        if (last && !last[1].startsWith(".") && !last[2].startsWith(".")) found = `${last[1]}/${last[2]}`;
      } finally { closeSync(fd); }
    } catch { return undefined; }
    hit = { stamp, thumb: found };
    thumbs.set(file, hit);
  }
  return hit.thumb && existsSync(join(artifacts, "chat-attach", hit.thumb)) ? `/terminus/chat-attach/${hit.thumb}` : undefined;
}
