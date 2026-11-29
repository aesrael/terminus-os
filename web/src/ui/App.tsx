import { forgetChats } from "../lib/saved.ts";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import * as api from "../lib/api.ts";
import { chatIdFor, chatMeta, randomId, rememberChat, pins, togglePin } from "../lib/store.ts";
import { Thread } from "./Thread.tsx";
import { cached, forget, keep, withBackend } from "../lib/cache.ts";
import { InboxThread } from "./InboxThread.tsx";
import { Echo } from "./Echo.tsx";
import { Settings } from "./Settings.tsx";
import { themeFrame } from "../lib/theme.ts";
import { inQuiet, listenForAlerts, quietHours, replyNotice, show, type InboxPing, type ReplyDone } from "../lib/alerts.ts";
import { Controls, type Sort } from "./list/Controls.tsx";
import { Icon } from "./list/Icon.tsx";
import { Banner, ChatRow, RichCard, type CardView, type RowView } from "./list/Rows.tsx";
import { ageOf, filedByChat, needsYouOf, needsYouReason, parseCard, previewOf, rowCardKeys, targetKey, threadRows, titleOf, topCards, targetOf, type CardCandidate, type CardSpec, type Target } from "./list/rules.ts";
import { baselineOf, markSeen, seenAt as readSeen } from "./list/seen.ts";

type Route = { view: "list" } | { view: "new"; draft: string } | { view: "chat"; backend: string; sessionID: string } | { view: "inbox"; thread: string } | { view: "page"; page: PageName } | { view: "echo" };

/** One chat-list row: a chat session, or a schedule/alert thread that has no chat of its own. */
interface Row {
  key: string; title: string; preview: string; updatedAt: number; href: string; schedule: boolean; tileId: string;
  session?: api.Session; thread?: string;
  /** The card a delivery into this row carries, and when it arrived. */
  card: CardSpec | null; cardAt: number;
}

const baseline = baselineOf(localStorage, Date.now());
const seenOf = (key: string) => readSeen(localStorage, key, baseline);

/** The server's own pages, shown inside the app so the menu stays put (as the phone's tabs do). */
const PAGES = [
  { id: "notes", src: "/notes", icon: "notes", nav: "notebook", label: "Notes" },
  { id: "artifacts", src: "/terminus", icon: "artifacts", nav: "artifacts", label: "Artifacts" },
  { id: "ops", src: "/ops", icon: "pulse", nav: "ops", label: "Ops" },
] as const;
type PageName = (typeof PAGES)[number]["id"];
const pageHash = (id: PageName) => `#/p/${id}`;

function parseRoute(hash: string): Route {
  const [, view, a, ...rest] = hash.split("/");
  if (view === "c" && a && rest.length) return { view: "chat", backend: a, sessionID: decodeURIComponent(rest.join("/")) };
  if (view === "p" && PAGES.some((p) => p.id === a)) return { view: "page", page: a as PageName };
  if (view === "i" && a) return { view: "inbox", thread: decodeURIComponent([a, ...rest].join("/")) };
  if (view === "echo") return { view: "echo" };
  if (view === "new") return { view: "new", draft: a ?? "" };
  return { view: "list" };
}

const chatHash = (backend: string, sessionID: string) => `#/c/${backend}/${encodeURIComponent(sessionID)}`;
const inboxHash = (thread: string) => `#/i/${encodeURIComponent(thread)}`;

export function App() {
  // A browser that has been here before opens straight on its last list; a lapsed login still drops to sign-in.
  const known = useRef(cached("backends")).current;
  const [auth, setAuth] = useState<"checking" | "out" | "in">(known ? "in" : "checking");
  const [backends, setBackends] = useState<api.Backend[]>(known?.backends ?? []);
  const [preferred, setPreferred] = useState(known?.defaultBackend ?? "opencode");
  const [error, setError] = useState("");

  const connect = useCallback(() => {
    setError("");
    api.backends().then(
      (r) => { keep("backends", r); setBackends(r.backends); setPreferred(r.defaultBackend); setAuth("in"); },
      (e: Error) => { if (e instanceof api.ApiError && e.status === 401) setAuth("out"); else setError(`Can't reach the server: ${e.message}`); },
    );
  }, []);

  useEffect(() => {
    api.setUnauthorizedHandler(() => { forget(); void forgetChats(); setAuth("out"); });
    connect();
  }, []);

  if (error && !known) return <main class="center"><p>{error}</p><button type="button" onClick={connect}>Try again</button></main>;
  if (auth === "checking") return <main class="center">Connecting…</main>;
  if (auth === "out") return <Login onDone={connect} />;
  return <Shell backends={backends} preferred={preferred} onDefaults={connect} onLogout={() => void api.logout().finally(() => { forget(); void forgetChats(); setAuth("out"); })} />;
}

function Login({ onDone }: { onDone: () => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  return (
    <main class="center">
      <form class="login" onSubmit={(e) => { e.preventDefault(); setError(""); api.login(token.trim()).then(onDone, (x: Error) => setError(x.message)); }}>
        <img src="/icon.png" alt="" width="72" height="72" />
        <h1>Terminus</h1>
        <label>Server token<input type="password" autocomplete="current-password" value={token} onInput={(e) => setToken(e.currentTarget.value)} autofocus /></label>
        {error && <div class="error" role="alert">{error}</div>}
        <button type="submit" class="send" disabled={!token.trim()}>Connect</button>
      </form>
    </main>
  );
}

function Shell({ backends, preferred, onDefaults, onLogout }: { backends: api.Backend[]; preferred: string; onDefaults: () => void; onLogout: () => void }) {
  const [settings, setSettings] = useState(false);
  useEffect(() => {
    const repaint = () => { for (const f of document.querySelectorAll<HTMLIFrameElement>("section.page iframe")) if (f.contentDocument) themeFrame(f.contentDocument); };
    addEventListener("terminus-theme-pref", repaint);
    return () => removeEventListener("terminus-theme-pref", repaint);
  }, []);
  const ready = backends.filter((b) => b.available && b.authenticated);
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  const [list, setList] = useState<api.Session[] | null>(() => cached("sessions") ?? null);
  const [inbox, setInbox] = useState<api.InboxEntry[]>(() => cached("inbox") ?? []);
  const [failed, setFailed] = useState<string[]>([]);
  const [filter, setFilter] = useState<"recent" | "schedules" | "unread">("recent");
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [activity, setActivity] = useState(false);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  /** Read state lives in localStorage; this re-renders the list after it changes. */
  const [, setSeenTick] = useState(0);
  /** Pages opened so far stay loaded, so switching tabs keeps your place. */
  const opened = useRef(new Set<PageName>());
  if (route.view === "page") opened.current.add(route.page);
  const echoOpened = useRef(false);
  if (route.view === "echo") echoOpened.current = true;
  const [newBackend, setNewBackend] = useState(() => (ready.some((b) => b.id === preferred) ? preferred : ready[0]?.id ?? preferred));
  /** The unsent new chat's id. It keeps that id after its first reply gives it a session. */
  const draft = useRef(`web-${randomId()}`);

  /** Each backend fills in as it answers, so a slow one (a cold agent CLI) holds up only its own chats. */
  const refresh = useCallback(async () => {
    void api.inbox().then((entries) => { keep("inbox", entries); setInbox(entries); }, () => {});
    const answered = await Promise.all(ready.map(async (b) => {
      try {
        const found = await api.sessions(b.id);
        // The chat id the server knows the session by (the phone's): deliveries and queued turns are filed under it.
        for (const s of found) if (s.chatId) rememberChat(b.id, s.id, s.chatId);
        setList((cur) => { const next = withBackend(cur ?? [], b.id, found); keep("sessions", next); return next; });
        return "";
      } catch {
        return b.label;
      }
    }));
    setFailed(answered.filter(Boolean));
    setList((cur) => cur ?? []);
  }, [backends]);
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;
  useEffect(() => { void refresh(); }, [backends]);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute(location.hash));
    const onVisible = () => { if (document.visibilityState === "visible") void latestRefresh.current(); };
    addEventListener("hashchange", onHash);
    document.addEventListener("visibilitychange", onVisible);
    return () => { removeEventListener("hashchange", onHash); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  // /search typed in a chat.
  useEffect(() => {
    const find = (e: Event) => { setSearching(true); setSearch(String((e as CustomEvent).detail ?? "")); location.hash = "#/"; };
    addEventListener("terminus-search", find);
    return () => removeEventListener("terminus-search", find);
  }, []);

  // So does the bell's panel. Beside a wide thread it is a fixed column, which this leaves alone.
  useEffect(() => {
    if (!activity) return;
    const onDown = (e: Event) => { if (!(e.target instanceof Element) || !e.target.closest(".activity, .bell")) setActivity(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setActivity(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [activity]);

  // The row menu closes on a tap outside it, or Escape.
  useEffect(() => {
    if (!menuKey) return;
    const onDown = (e: Event) => { if (!(e.target instanceof Element) || !e.target.closest(".row-wrap")) setMenuKey(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuKey(null); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [menuKey]);

  const startNew = () => {
    draft.current = `web-${randomId()}`;
    location.hash = `#/new/${draft.current}`;
  };
  const [picked, setPicked] = useState(() => localStorage.getItem("terminus.web.scope") ?? "");
  const scope = picked && (picked === "all" || ready.some((b) => b.id === picked)) ? picked : ready.some((b) => b.id === preferred) ? preferred : "all";
  const pickScope = (id: string) => { localStorage.setItem("terminus.web.scope", id); setPicked(id); if (id !== "all") setNewBackend(id); };
  const [sort, setSort] = useState<Sort>(() => (localStorage.getItem("terminus.web.sort") as Sort | null) ?? "newest");
  const pickSort = (next: Sort) => { localStorage.setItem("terminus.web.sort", next); setSort(next); };
  const see = (key: string, at: number) => { markSeen(localStorage, key, at); setSeenTick((n) => n + 1); };

  const backend = route.view === "chat" ? route.backend : newBackend;
  const sessionID = route.view === "chat" ? route.sessionID : "";
  // On wide screens the home route shows a blank new chat beside the list.
  const chatId = route.view === "chat" ? chatIdFor(backend, sessionID) : draft.current;
  const chatTitle = (s: api.Session) => titleOf(s.title || chatMeta(chatIdFor(s.backend, s.id)).title || "Untitled") || "Untitled";
  const listed = list?.find((s) => s.backend === backend && s.id === sessionID);
  const title = (listed && chatTitle(listed)) || chatMeta(chatId).title || (sessionID ? "Untitled" : "");

  const now = Date.now();
  const chatIds = new Set((list ?? []).map((s) => chatIdFor(s.backend, s.id)));
  const filed = filedByChat(inbox, chatIds);
  const threads = threadRows(inbox, chatIds);
  const hrefOf = (t: Target) => {
    if ("thread" in t) return inboxHash(t.thread);
    const s = (list ?? []).find((x) => chatIdFor(x.backend, x.id) === t.chat);
    return s ? chatHash(s.backend, s.id) : "#/";
  };

  /** What the live link's events are judged against: the latest render's. */
  const heard = useRef({ reply: (_: ReplyDone) => {}, inbox: (_: InboxPing) => {} });
  const watching = (key: string) => document.visibilityState === "visible" && document.hasFocus()
    && (((route.view === "chat" || route.view === "new") && key === chatId) || (route.view === "inbox" && key === route.thread));
  const sessionOf = (key: string) => (list ?? []).find((s) => chatIdFor(s.backend, s.id) === key);
  heard.current = {
    reply: (e) => {
      void latestRefresh.current();
      if (watching(e.chatId)) return;
      const s = sessionOf(e.chatId);
      // A chat too new to be listed has no address yet: the tap then just brings the app forward.
      void show(replyNotice(e, s ? chatTitle(s) : chatMeta(e.chatId).title ?? "", s ? chatHash(s.backend, s.id) : ""));
    },
    inbox: (ping) => void api.inbox().then((entries) => {
      keep("inbox", entries);
      setInbox(entries);
      const entry = entries.find((x) => x.job === ping.job && x.at === ping.at);
      const target = entry && targetOf(entry, chatIds);
      if (!entry || !target || watching(targetKey(target)) || inQuiet(new Date().getHours(), quietHours())) return;
      const s = "chat" in target ? sessionOf(target.chat) : undefined;
      const title = entry.kind === "reply" && s ? chatTitle(s) : entry.title || entry.job;
      void show({ title, body: previewOf(entry.body || entry.title, 160), tag: `inbox:${entry.job}:${entry.at}`, hash: hrefOf(target) });
    }, () => {}),
  };
  useEffect(() => listenForAlerts({ reply: (e) => heard.current.reply(e), inbox: (e) => heard.current.inbox(e) }), []);

  const chatRows: Row[] = (list ?? []).map((s) => {
    const key = chatIdFor(s.backend, s.id);
    const latest = filed.get(key)?.at(-1);
    // A delivery filed into this chat is its newest news once it is later than the chat's own update.
    const fresh = !!latest && latest.at >= s.updatedAt;
    return {
      key, session: s, schedule: false, tileId: s.id, href: chatHash(s.backend, s.id),
      title: chatTitle(s), updatedAt: Math.max(s.updatedAt, latest?.at ?? 0),
      preview: fresh ? previewOf(latest!.title || latest!.body) : previewOf(s.preview ?? ""),
      card: fresh ? parseCard(latest!.card) : null, cardAt: latest?.at ?? 0,
    };
  });
  const threadRowList: Row[] = threads.map((t) => ({
    key: t.thread, thread: t.thread, schedule: true, tileId: t.thread, href: inboxHash(t.thread),
    title: t.title, preview: t.preview, updatedAt: t.updatedAt, card: t.card, cardAt: t.updatedAt,
  }));
  // One backend's chats at a time, as on the phone; schedules belong to every backend.
  const scoped = chatRows.filter((r) => scope === "all" || r.session!.backend === scope);
  const unreadFirst = (r: Row) => (sort === "activity" && r.updatedAt > seenOf(r.key) ? 1 : 0);
  const pinned = new Set(pins());
  const top1 = (r: Row) => (pinned.has(r.key) ? 1 : 0);
  const allRows = [...scoped, ...threadRowList].sort((a, b) => top1(b) - top1(a) || (sort === "name" ? a.title.localeCompare(b.title) : unreadFirst(b) - unreadFirst(a) || b.updatedAt - a.updatedAt));
  const onScreen = route.view === "chat" ? chatId : route.view === "inbox" ? route.thread : "";
  const unread = (r: Row) => r.key !== onScreen && r.updatedAt > seenOf(r.key);
  const needle = search.trim().toLowerCase();
  const openRow = allRows.find((r) => r.key === onScreen);
  if (openRow && openRow.updatedAt > seenOf(openRow.key) && document.visibilityState === "visible") markSeen(localStorage, openRow.key, openRow.updatedAt);
  // The plain recent list: no search, no tab. Only it shows the banner, the top cards and the cards in place (Android's sections).
  const plain = !needle && filter === "recent";
  const dated = plain && sort === "newest";

  const cands: CardCandidate[] = allRows.filter((r) => r.card).map((r) => ({ key: r.key, at: r.cardAt, card: r.card!, unread: unread(r) }));
  const top = plain ? topCards(cands, now) : [];
  const topKeys = new Set(top.map((c) => c.key));
  const inPlace = plain ? rowCardKeys(cands, now) : new Set<string>();
  const banner = plain ? needsYouOf(inbox, chatIds, seenOf, now) : null;
  const bannerKey = banner ? targetKey(banner.target) : "";
  const shown = allRows.filter((r) =>
    (!needle || `${r.title} ${r.preview}`.toLowerCase().includes(needle)) &&
    (filter !== "schedules" || r.schedule) &&
    (filter !== "unread" || unread(r)) &&
    !topKeys.has(r.key) && !(banner && r.key === bannerKey));
  // Date headers only on the plain recent list, as Android: not while searching or on a backend tab.
  const items: Array<{ section: string } | { row: Row }> = [];
  let section = "";
  for (const r of shown) {
    if (dated) {
      const label = pinned.has(r.key) ? "Pinned" : sectionOf(r.updatedAt, now);
      if (label !== section) { items.push({ section: label }); section = label; }
    }
    items.push({ row: r });
  }

  const bellDot = inbox.some((e) => { const t = targetOf(e, chatIds); return !!t && e.at > seenOf(targetKey(t)); });
  const rowView = (r: Row): RowView => ({
    key: r.key, href: r.href, title: r.title, initial: initialOf(r.title), preview: r.preview, time: rowTime(r.updatedAt, now),
    tile: tileOf(r.tileId), thumb: r.session?.thumb, unread: unread(r), schedule: r.schedule,
    current: route.view === "chat" ? r.key === chatId : route.view === "inbox" && r.key === route.thread,
  });
  const cardView = (r: Row, c: CardCandidate): CardView => ({
    key: r.key, href: r.href, accent: c.card.accent, icon: c.card.icon, label: c.card.title || r.title,
    age: ageOf(c.at, now), summary: c.card.summary || r.preview, detail: c.card.detail, button: c.card.button,
  });
  const rename = async (r: Row) => {
    const s = r.session!;
    const next = window.prompt("Rename chat", r.title)?.trim();
    if (!next) return;
    try { await api.renameSession(s.backend, s.id, r.key, next); await refresh(); } catch (e) { window.alert((e as Error).message); }
  };
  const remove = async (r: Row) => {
    const s = r.session!;
    if (!window.confirm(`Delete “${r.title}”? This can't be undone.`)) return;
    try {
      await api.deleteSession(s.backend, s.id, r.key);
      if (route.view === "chat" && route.backend === s.backend && route.sessionID === s.id) location.hash = "#/";
      await refresh();
    } catch (e) { window.alert((e as Error).message); }
  };

  const bannerCard = banner ? parseCard(banner.entry.card) : null;
  const bannerRow = banner ? allRows.find((r) => r.key === bannerKey) : undefined;

  const navItem = (p: (typeof PAGES)[number]) => {
    const on = route.view === "page" && route.page === p.id;
    return <a class={`nav-item${on ? " active" : ""}`} href={pageHash(p.id)} aria-current={on ? "page" : undefined}><Icon name={p.icon} /><small>{p.nav}</small></a>;
  };

  return (
    <div class={`shell ${route.view === "list" ? "on-list" : route.view === "page" || route.view === "echo" ? "on-page" : "on-thread"}`}>
      <nav class="sidebar" aria-label="Chats">
        <header>
          <img src="/icon.png" alt="" width="36" height="36" class="logo" />
          <strong>terminus</strong>
          <span class="dot" role="img" aria-label="Server online" />
          <span class="spacer" />
          <button type="button" class="round bell" onClick={() => setActivity(!activity)} aria-label="Activity" title="Activity"><Icon name="bell" size={18} />{bellDot && <i />}</button>
          <button type="button" class="round" onClick={() => setSearching(!searching)} aria-label="Search chats" title="Search chats"><Icon name="search" size={18} /></button>
          <button type="button" class="round" onClick={startNew} aria-label="New chat" title="New chat"><Icon name="plus" size={18} /></button>
          <button type="button" class="round settings" onClick={() => setSettings(true)} aria-label="Settings" title="Settings"><Icon name="gear" size={18} /></button>
        </header>
        {searching && <input type="search" placeholder="Search conversations, files, or code…" aria-label="Search chats" value={search} onInput={(e) => setSearch(e.currentTarget.value)} autofocus />}
        <div class="tabs">
          {(["recent", "schedules", "unread"] as const).map((tab) => <button type="button" key={tab} class={filter === tab ? "on" : ""} aria-pressed={filter === tab ? "true" : "false"} onClick={() => setFilter(tab)}>{tab === "recent" ? "Recent" : tab[0].toUpperCase() + tab.slice(1)}</button>)}
          <Controls scope={scope} backends={ready.map((b) => ({ id: b.id, label: b.label }))} onScope={pickScope} sort={sort} onSort={pickSort} />
        </div>
        {failed.length > 0 && <div class="muted pad">Couldn't list {failed.join(", ")} chats.</div>}
        <ul>
          {banner && bannerRow && (
            <Banner
              href={hrefOf(banner.target)} accent={bannerCard?.accent}
              kicker={`${bannerCard?.title || "Needs you"} · ${ageOf(banner.entry.at, now)}`}
              title={bannerRow.title} sub={needsYouReason(banner.entry.title, banner.entry.body)}
              button={bannerCard?.button || "Open"}
              onDismiss={() => see(bannerKey, Math.max(banner.entry.at, bannerRow.updatedAt))}
            />
          )}
          {top.map((c) => {
            const r = allRows.find((x) => x.key === c.key)!;
            return <RichCard key={`top/${c.key}`} card={cardView(r, c)} onDismiss={() => see(c.key, r.updatedAt)} />;
          })}
          {!list && <li class="muted pad">Loading…</li>}
          {!!list && !shown.length && !top.length && !banner && <li class="muted pad">No chats.</li>}
          {items.map((it) => {
            if ("section" in it) return <li key={`section/${it.section}`} class="section">{it.section}</li>;
            const r = it.row;
            const c = inPlace.has(r.key) ? cands.find((x) => x.key === r.key) : undefined;
            if (c) return <RichCard key={`card/${r.key}`} card={cardView(r, c)} onDismiss={() => see(r.key, r.updatedAt)} />;
            return (
              <ChatRow
                key={`row/${r.key}`}
                row={rowView(r)}
                menuOpen={menuKey === r.key}
                onMenu={(open) => setMenuKey(open ? r.key : null)}
                onOpen={() => see(r.key, r.updatedAt)}
                onToggleRead={() => see(r.key, unread(r) ? r.updatedAt : r.updatedAt - 1)}
                pinned={pinned.has(r.key)}
                onPin={() => { togglePin(r.key); setSeenTick((n) => n + 1); }}
                onRename={r.session ? () => void rename(r) : undefined}
                onDelete={r.session ? () => void remove(r) : undefined}
              />
            );
          })}
        </ul>
        <footer>
          <a href="#/echo" aria-current={route.view === "echo" ? "page" : undefined}>Echo</a>
          {PAGES.map((p) => <a key={p.id} href={pageHash(p.id)} aria-current={route.view === "page" && route.page === p.id ? "page" : undefined}>{p.label}</a>)}
          <button type="button" onClick={onLogout}>Log out</button>
        </footer>
      </nav>
      {PAGES.filter((p) => opened.current.has(p.id)).map((p) => (
        <section key={p.id} class="page" hidden={!(route.view === "page" && route.page === p.id)}><iframe
            src={p.src} title={p.label}
            onLoad={(e) => { const inside = e.currentTarget.contentWindow; if (inside) themeFrame(inside.document); }}
          /></section>
      ))}
      {echoOpened.current && <Echo shown={route.view === "echo"} />}
      {route.view === "page" || route.view === "echo" ? null : route.view === "inbox" ? <InboxThread thread={route.thread} entries={threads.find((x) => x.thread === route.thread)?.entries ?? []} /> : ready.length ? (
        <Thread
          key={`${backend}/${chatId}`}
          chatId={chatId} backend={backend} sessionID={sessionID} title={title}
          info={backends.find((b) => b.id === backend)} backends={backends}
          onBackend={setNewBackend}
          onSession={(sid) => {
            // Only move the address if this chat is still the one on screen.
            if (chatId === draft.current && parseRoute(location.hash).view !== "chat") {
              history.replaceState(null, "", chatHash(backend, sid));
              setRoute(parseRoute(location.hash));
            }
            void refresh();
          }}
          onChanged={() => { setSeenTick((n) => n + 1); void refresh(); }}
          onNew={startNew}
        />
      ) : <section class="thread"><div class="empty">No backend is ready on this server. Sign in to one on the host, then reload.</div></section>}
      <aside class={`activity ${activity ? "open" : ""}`} aria-label="Activity"><Activity entries={inbox} onOpen={(e) => { const t = targetOf(e, chatIds); if (!t) return; setActivity(false); see(targetKey(t), e.at); location.hash = hrefOf(t); }} /></aside>
      <nav class="bottom-nav" aria-label="Main navigation">
        <a class={`nav-item${route.view === "echo" ? " active" : ""}`} href="#/echo" aria-current={route.view === "echo" ? "page" : undefined}><Icon name="echo" /><small>echo</small></a>
        {navItem(PAGES[0])}
        <a class={`nav-item${route.view !== "page" && route.view !== "echo" ? " active" : ""}`} href="#/" aria-current={route.view !== "page" && route.view !== "echo" ? "page" : undefined}><Icon name="chat" /><small>chat</small></a>
        {navItem(PAGES[1])}
        {navItem(PAGES[2])}
      </nav>
      {settings && <Settings backends={backends.filter((b) => b.available)} onClose={() => setSettings(false)} onLogout={onLogout}
        onSaved={(id) => { if (id !== preferred) setNewBackend(id); dispatchEvent(new Event("terminus-defaults")); onDefaults(); }} />}
    </div>
  );
}

function Activity({ entries, onOpen }: { entries: api.InboxEntry[]; onOpen: (e: api.InboxEntry) => void }) {
  const recent = entries.filter((e) => e.at >= Date.now() - 86_400_000).slice().reverse();
  return <><header><strong>Activity</strong><small>Last 24 hours</small></header>{recent.length ? <ul>{recent.map((e) => <li key={`${e.job}/${e.at}`}><button type="button" onClick={() => onOpen(e)}><b>{e.title || e.job}</b><span>{previewOf(e.body, 100)}</span><small>{rowTime(e.at, Date.now())}</small></button></li>)}</ul> : <p class="muted pad">No activity in the last 24 hours.</p>}</>;
}

/** Chat times are epoch milliseconds; older servers sent seconds. */
const toMs = (t: number): number => (t < 1e12 ? t * 1000 : t);

/** Local midnight of the day `offset` days from `ms`'s day (0 = today, -1 = yesterday). */
function dayStart(ms: number, offset = 0): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d.getTime();
}

/** A date for older chats: "3 Nov", plus the year when it isn't this year. */
function dated(ms: number, now: number): string {
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return new Date(ms).toLocaleDateString([], sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}

/** The list's section header for a chat's date: Today, Yesterday, then the date (Android's buckets). */
function sectionOf(t: number, now: number): string {
  if (!t) return "Earlier";
  const ms = toMs(t);
  if (ms >= dayStart(now)) return "Today";
  if (ms >= dayStart(now, -1)) return "Yesterday";
  return dated(ms, now);
}

/** A row's time, as Android's smartDate: clock today, Yesterday, a weekday within the week, else the date. */
function rowTime(t: number, now: number): string {
  if (!t) return "";
  const ms = toMs(t);
  if (ms >= dayStart(now)) return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (ms >= dayStart(now, -1)) return "Yesterday";
  if (ms >= dayStart(now, -6)) return new Date(ms).toLocaleDateString([], { weekday: "long" });
  return dated(ms, now);
}

/** The tile's letter: the first letter or digit of the title, or a dot (as the Android list). */
function initialOf(title: string): string {
  const c = title.match(/[\p{L}\p{N}]/u)?.[0];
  return c ? c.toLocaleUpperCase() : "•";
}

/** Stable tile colour per chat: the same String.hashCode and 8-tile palette the Android list uses. */
function tileOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return (h & 0x7fffffff) % 8;
}
