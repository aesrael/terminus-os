import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import type { Json } from "./util.js";

const ID = /^dlg-[0-9]{8}-[0-9]{6}-[0-9]{4}$/;

/** Return the transcript path for a valid id, or null without touching the filesystem. */
export function delegateTranscriptPath(id: string, home = homedir()): string | null {
  return ID.test(id) ? join(home, ".config", "terminus", "delegate", id, "transcript.json") : null;
}

export function handleDelegateTranscript(res: ServerResponse, id: string, json: typeof import("./http.js").json, home = homedir()): void {
  res.setHeader("Cache-Control", "no-store");
  const path = delegateTranscriptPath(id, home);
  if (!path) { json(res, 404, { error: "not found" }); return; }
  try {
    if (!existsSync(path)) { json(res, 404, { error: "not found" }); return; }
    const data = JSON.parse(readFileSync(path, "utf8")) as Json;
    json(res, 200, data);
  } catch { json(res, 404, { error: "not found" }); }
}
