/** A Claude transcript's thread rows, kept between requests. Transcripts only grow and reach hundreds of
 *  megabytes, so after the first read only the lines added since are read and parsed. Reading is in pieces,
 *  so the server keeps answering meanwhile. */
import { statSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { threadParser, type ThreadRow } from "./claude-thread.js";

const CHUNK = 4 * 1024 * 1024;
const KEEP_FILES = 16;
/** Bytes before the read position, compared next time to notice a file that was rewritten. */
const MARK = 64;

interface Entry { parser: ReturnType<typeof threadParser>; ino: number; offset: number; mark: Buffer }
const kept = new Map<string, Entry>();
const queue = new Map<string, Promise<unknown>>();

/** Changes whenever the transcript does; null when there is no such file. */
export function fileVersion(file: string): string | null {
  try {
    const s = statSync(file);
    return `${s.ino}-${s.size}-${Math.trunc(s.mtimeMs)}`;
  } catch {
    return null;
  }
}

async function before(handle: FileHandle, offset: number): Promise<Buffer> {
  const length = Math.min(MARK, offset);
  const out = Buffer.alloc(length);
  if (length) await handle.read(out, 0, length, offset - length);
  return out;
}

async function catchUp(file: string, summarize: (input: unknown) => string, chunk: number): Promise<ThreadRow[]> {
  const handle = await open(file, "r");
  try {
    const { size, ino } = await handle.stat();
    let entry = kept.get(file);
    kept.delete(file);
    if (entry && (entry.ino !== ino || size < entry.offset || !(await before(handle, entry.offset)).equals(entry.mark))) entry = undefined;
    entry ??= { parser: threadParser(summarize), ino, offset: 0, mark: Buffer.alloc(0) };
    const buffer = Buffer.alloc(chunk);
    /** The start of a line whose end hasn't been read (or written) yet. */
    let carry: Buffer[] = [];
    for (let at = entry.offset; at < size;) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(chunk, size - at), at);
      if (!bytesRead) break;
      at += bytesRead;
      const piece = buffer.subarray(0, bytesRead);
      const end = piece.lastIndexOf(10) + 1;
      if (!end) { carry.push(Buffer.from(piece)); continue; }
      for (const line of Buffer.concat([...carry, piece.subarray(0, end)]).toString("utf8").split("\n")) entry.parser.push(line);
      carry = end < bytesRead ? [Buffer.from(piece.subarray(end))] : [];
      entry.offset = at - (bytesRead - end);
    }
    entry.mark = await before(handle, entry.offset);
    kept.set(file, entry);
    if (kept.size > KEEP_FILES) kept.delete(kept.keys().next().value!);
    return entry.parser.rows();
  } finally {
    await handle.close();
  }
}

/** One read at a time per file: two requests must not feed the same parser. */
export function readThread(file: string, summarize: (input: unknown) => string, chunk = CHUNK): Promise<ThreadRow[]> {
  const run = (queue.get(file) ?? Promise.resolve()).catch(() => undefined).then(() => catchUp(file, summarize, chunk));
  queue.set(file, run);
  void run.catch(() => undefined).then(() => { if (queue.get(file) === run) queue.delete(file); });
  return run;
}
