/** A schedule's own thread: its deliveries, drawn as the phone draws them. */
import type { InboxEntry } from "../lib/api.ts";
import { deliveryRow, PAGE_ROWS } from "../lib/page.ts";
import { PhoneThread } from "./PhoneThread.tsx";
import { threadName } from "./list/rules.ts";

export function InboxThread({ thread, entries }: { thread: string; entries: InboxEntry[] }) {
  const messages = entries.flatMap((e) => deliveryRow(e) ?? []).slice(-PAGE_ROWS);
  const last = entries.at(-1);
  const title = thread === "alerts" ? "Alerts" : last ? threadName(last.job, entries.map((e) => e.title).reverse()) : thread;
  return (
    <section class="thread">
      <header class="thread-head">
        <a class="back" href="#/" aria-label="Back to chats">‹</a>
        <h1>{title}</h1>
        <span class="model-chip">schedule</span>
      </header>
      <PhoneThread
        key={thread} page={{ messages, waiting: [] }} chatId={thread.replace(/[^A-Za-z0-9_-]/g, "-")}
        onLink={() => { /* app actions: read-only here */ }}
      />
    </section>
  );
}
