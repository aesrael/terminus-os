/** How long files stay in the artifacts gallery before they are pruned. One value for every client
 *  (Settings → Files, through /api/defaults), kept in .run/retention.json. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDir } from "./paths.js";

/** 0 = never delete. */
export const RETENTION_CHOICES: readonly number[] = [3, 7, 30, 90, 0];
export const DEFAULT_RETENTION_DAYS = 30;

export const isRetentionChoice = (v: unknown): v is number => typeof v === "number" && RETENTION_CHOICES.includes(v);

const file = () => join(runDir(), "retention.json");

/** Until a choice is saved: MEDIA_RETENTION_DAYS, else the default. */
function unsaved(): number {
  const env = Number(process.env.MEDIA_RETENTION_DAYS);
  return Number.isInteger(env) && env > 0 ? env : DEFAULT_RETENTION_DAYS;
}

export function retentionDays(): number {
  let raw: string;
  try {
    raw = readFileSync(file(), "utf8");
  } catch (e) {
    // A saved choice that can't be read must not cost files, so only "never saved" falls back to the default.
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? unsaved() : 0;
  }
  try {
    const days = (JSON.parse(raw) as { days?: unknown }).days;
    return isRetentionChoice(days) ? days : 0;
  } catch {
    return 0;
  }
}

export function saveRetentionDays(days: number): void {
  mkdirSync(runDir(), { recursive: true, mode: 0o700 });
  const tmp = `${file()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ days }), { mode: 0o600 });
  renameSync(tmp, file());
}
