/** The phone's Echo tab (activity_main.xml echoPane), showing what the server holds. The browser doesn't
 *  record yet, so the record button is shown switched off. */
import { useEffect, useRef, useState } from "preact/hooks";
import * as api from "../lib/api.ts";
import { byDay, dayLabel, length, recordingsOf, size, slot, type Recording } from "../lib/recordings.ts";
import { Rows, Sheet } from "./Sheet.tsx";

export function Echo({ shown }: { shown: boolean }) {
  const [list, setList] = useState<Recording[] | null>(null);
  const [days, setDays] = useState(30);
  const [error, setError] = useState("");
  /** Days opened or closed by hand; otherwise only the newest is open. */
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [lengths, setLengths] = useState<Record<string, number>>({});
  const [playing, setPlaying] = useState("");
  const [menu, setMenu] = useState<Recording | null>(null);
  const player = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (!shown) return;
    let gone = false;
    api.gallery().then(
      (g) => { if (!gone) { setList(recordingsOf(g)); setDays(g.retentionDays ?? 30); setError(""); } },
      (e: Error) => { if (!gone) setError(e.message); },
    );
    return () => { gone = true; };
  }, [shown]);

  const groups = byDay(list ?? []);
  const isOpen = (day: string) => open[day] ?? day === groups[0]?.[0];

  // Lengths come from each file's header, read for the days on show only.
  const wanted = groups.filter(([d]) => isOpen(d)).flatMap(([, r]) => r).filter((r) => !(r.name in lengths));
  useEffect(() => {
    if (!shown) return;
    for (const r of wanted) {
      const probe = new Audio();
      probe.preload = "metadata";
      probe.onloadedmetadata = () => { if (Number.isFinite(probe.duration)) setLengths((cur) => ({ ...cur, [r.name]: probe.duration })); };
      probe.src = r.href;
    }
  }, [shown, wanted.map((r) => r.name).join()]);

  const play = (r: Recording) => {
    const audio = player.current!;
    if (playing === r.name) { audio.pause(); return setPlaying(""); }
    audio.src = r.href;
    setPlaying(r.name);
    audio.play().catch(() => { setPlaying(""); setError("Can't play that recording."); });
  };

  const total = (list ?? []).reduce((n, r) => n + r.bytes, 0);

  return (
    <section class="page echo" hidden={!shown}>
      <div class="echo-body">
        <header><img src="/icon.png" alt="" width="36" height="36" /><strong>terminus</strong></header>
        <div class="echo-card">
          <button type="button" class="orb" aria-label="Record" disabled />
          <b>{playing ? "playing" : "recording is off here"}</b>
          <small>{playing || "record in the phone app"}</small>
        </div>
        <div class="echo-stats">
          <div><b>{list ? list.length : "–"}</b><small>on server</small></div>
          <div><b>{list ? size(total) : "–"}</b><small>stored</small></div>
        </div>
        <h2>recordings</h2>
        {error && <p class="echo-note err" role="alert">{error}</p>}
        {!list && !error && <p class="echo-note">Loading…</p>}
        {list && !list.length && <p class="echo-note">no recordings yet</p>}
        {groups.map(([day, items]) => (
          <div key={day}>
            <button type="button" class="day" aria-expanded={isOpen(day) ? "true" : "false"} onClick={() => setOpen({ ...open, [day]: !isOpen(day) })}>
              <span>{dayLabel(day, Date.now())}</span><small>{items.length} chunk{items.length === 1 ? "" : "s"}</small><i>{isOpen(day) ? "︿" : "﹀"}</i>
            </button>
            {isOpen(day) && (
              <ul>
                {items.map((r) => (
                  <li key={r.name}>
                    <button type="button" class="play" aria-label={`${playing === r.name ? "Stop" : "Play"} ${slot(r, lengths[r.name])}`} onClick={() => play(r)}>{playing === r.name ? "■" : "▶"}</button>
                    <span>
                      <b>{slot(r, lengths[r.name])}</b>
                      <small>{[lengths[r.name] ? length(lengths[r.name]) : "", size(r.bytes), r.label].filter(Boolean).join(" · ")}</small>
                    </span>
                    <button type="button" class="more" aria-label="More actions" onClick={() => setMenu(r)}>⋯</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {list && <p class="echo-note">{days ? `The server keeps recordings for ${days} days.` : "The server keeps recordings until you delete them."}</p>}
        <audio ref={player} onEnded={() => setPlaying("")} />
      </div>
      {menu && (
        <Sheet title={menu.name} onClose={() => setMenu(null)}>
          <Rows onClose={() => setMenu(null)} rows={[
            { label: playing === menu.name ? "Stop" : "Play", action: () => play(menu) },
            { label: "Download", sub: size(menu.bytes), action: () => { const a = document.createElement("a"); a.href = menu.href; a.download = menu.name; a.click(); } },
          ]} />
        </Sheet>
      )}
    </section>
  );
}
