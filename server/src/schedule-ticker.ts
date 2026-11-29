/** Scheduler ticker + watchdog.
 *
 *  The per-minute launchd job that runs `schedule.py run-due` can die silently: macOS holds a Python that was
 *  just upgraded at a Desktop-permission prompt before it reads the script, so no code inside schedule.py can
 *  notice. This runs in the server, a separate process:
 *
 *  - every minute it runs `schedule.py run-due` itself (the script's flock keeps it single-flight with launchd,
 *    which stays as the backup runner), killing a child that never takes the lock within START_GUARD_MS;
 *  - it reads ~/.config/terminus/schedule/heartbeat.json (written by run-due when it takes and releases the
 *    lock, from either runner) and posts one inbox alert when no run has finished for STALE_MS, or one run has
 *    held the lock for STUCK_MS; one more note when it recovers.
 *
 *  The verdict is a pure exported function so it is tested without a clock or a filesystem. */
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { appendInbox } from "./inbox.js";
import { repoRoot } from "./paths.js";
import { terminateTree } from "./tree-kill.js";

const STORE = join(homedir(), ".config", "terminus", "schedule");
const HEARTBEAT = join(STORE, "heartbeat.json");
const ALERTED = join(STORE, "heartbeat.alerted");
const TICK_MS = 60_000;
const START_GUARD_MS = 90_000;
const STALE_MS = 5 * 60_000;
const STUCK_MS = 45 * 60_000;
const STARTED = Date.now();

export type Heartbeat = { at: number; running: boolean; since: number };
export type Verdict = "ok" | "stale" | "stuck";

/** No heartbeat yet counts from server start, so a fresh install isn't an alert before the first tick. */
export function heartbeatVerdict(hb: Heartbeat | null, now: number, startedAt = STARTED): Verdict {
  const h = hb ?? { at: startedAt, running: false, since: startedAt };
  if (h.running) return now - h.since > STUCK_MS ? "stuck" : "ok";
  return now - h.at > STALE_MS ? "stale" : "ok";
}

function readHeartbeat(): Heartbeat | null {
  try {
    const j = JSON.parse(readFileSync(HEARTBEAT, "utf8"));
    if (typeof j.at !== "number") return null;
    return { at: j.at * 1000, running: j.running === true, since: (Number(j.since) || j.at) * 1000 };
  } catch {
    return null;
  }
}

function pythonBin(): string {
  const env = (process.env.TERMINUS_PYTHON || "").trim();
  const candidates = [env, "/usr/local/opt/python@3.14/bin/python3.14", "/opt/homebrew/bin/python3", "/usr/bin/python3"];
  return candidates.find((p) => p && existsSync(p)) ?? "python3";
}

let running = false;

function tick(): void {
  if (running) return;
  const started = Date.now();
  let log: number | undefined;
  try {
    log = openSync(join(STORE, "ticker.log"), "a");
    const child = spawn(pythonBin(), [join(repoRoot(), "skills", "schedule", "schedule.py"), "run-due"], {
      cwd: repoRoot(),
      stdio: ["ignore", log, log],
      env: { ...process.env, TERMINUS_TICK_BY: "server" },
    });
    running = true;
    const guard = setTimeout(() => {
      const hb = readHeartbeat();
      if (!hb || hb.at < started) {
        console.log("schedule-ticker: run-due never took the lock, killing it");
        void terminateTree(child.pid, { gracefulMs: 500 });
      }
    }, START_GUARD_MS);
    const cap = setTimeout(() => void terminateTree(child.pid, { gracefulMs: 2000 }), STUCK_MS);
    const done = () => {
      clearTimeout(guard);
      clearTimeout(cap);
      running = false;
    };
    child.once("exit", done);
    child.once("error", (e) => {
      console.log(`schedule-ticker: spawn failed (${e.message})`);
      done();
    });
  } catch (e) {
    console.log(`schedule-ticker: ${(e as Error).message}`);
    running = false;
  } finally {
    if (log !== undefined) closeSync(log);
  }
}

async function watch(): Promise<void> {
  const verdict = heartbeatVerdict(readHeartbeat(), Date.now());
  const alerted = existsSync(ALERTED);
  if (verdict !== "ok" && !alerted) {
    writeFileSync(ALERTED, verdict);
    const what = verdict === "stuck"
      ? "One run has held the lock for over 45 minutes."
      : "No run has finished for over 5 minutes, so reminders and briefs are not firing.";
    await appendInbox("scheduler-watchdog", "Scheduler stalled", `${what} Overdue jobs fire when it recovers; ones past their grace window are logged as missed.`, undefined, { priority: "high" });
  } else if (verdict === "ok" && alerted) {
    try { unlinkSync(ALERTED); } catch { /* already gone */ }
    await appendInbox("scheduler-watchdog", "Scheduler recovered", "Runs are completing again.");
  }
}

/** Off with TERMINUS_SCHEDULE_TICKER=0 (e.g. a second server on another port). */
export function startScheduleTicker(): void {
  if (process.env.TERMINUS_SCHEDULE_TICKER === "0") return;
  tick();
  setInterval(tick, TICK_MS).unref();
  setInterval(() => void watch().catch(() => {}), TICK_MS).unref();
}
