import { Icon } from "./Icon.tsx";
import { ACCENTS } from "./rules.ts";

/** One chat-list row (Android's item_session.xml): 44px tile, title and preview, and the right column. */
export interface RowView {
  key: string; href: string; title: string; initial: string; preview: string; time: string;
  tile: number; thumb?: string; unread: boolean; schedule: boolean; current: boolean;
}

export function ChatRow({ row, menuOpen, onMenu, onOpen, onToggleRead, pinned, onPin, onRename, onDelete }: {
  row: RowView; menuOpen: boolean; onMenu: (open: boolean) => void; onOpen: () => void; onToggleRead: () => void;
  pinned: boolean; onPin: () => void; onRename?: () => void; onDelete?: () => void;
}) {
  return (
    <li class="row-wrap">
      <div class={`row${row.unread ? " unread" : ""}${row.current ? " current" : ""}`}>
        <a class="row-link" href={row.href} onClick={onOpen} aria-current={row.current ? "page" : undefined}>
          <span class="tile" style={{ background: `var(--tile-${row.tile})` }} aria-hidden="true">
            {row.initial}
            {row.thumb && <img src={row.thumb} alt="" loading="lazy" onError={(e) => e.currentTarget.remove()} />}
          </span>
          <span class="row-main">
            <span class="row-title">{row.title}</span>
            <small>{row.preview}</small>
          </span>
        </a>
        <span class="row-end">
          <span class="row-meta">
            {row.schedule && <em class="schedule-pill">schedule</em>}
            <span class="dot-slot">{row.unread && <i class="unread-dot" role="img" aria-label="unread" />}</span>
            <button type="button" class="menu-btn" aria-label="Chat options" aria-haspopup="menu" aria-expanded={menuOpen ? "true" : "false"} onClick={() => onMenu(!menuOpen)}>⋮</button>
          </span>
          <span class="row-time">{row.time}</span>
        </span>
      </div>
      {menuOpen && (
        <div class="row-menu" role="menu">
          <button type="button" role="menuitem" onClick={() => { onMenu(false); onToggleRead(); }}>{row.unread ? "Mark as read" : "Mark as unread"}</button>
          <a role="menuitem" href={row.href} onClick={() => { onMenu(false); onOpen(); }}>Open</a>
          <button type="button" role="menuitem" onClick={() => { onMenu(false); onPin(); }}>{pinned ? "Unpin" : "Pin"}</button>
          {onRename && <button type="button" role="menuitem" onClick={() => { onMenu(false); onRename(); }}>Rename</button>}
          {onDelete && <button type="button" role="menuitem" class="danger" onClick={() => { onMenu(false); onDelete(); }}>Delete</button>}
        </div>
      )}
    </li>
  );
}

/** A delivery drawn as a card (Android's item_rich_card.xml): the accent fills it, the button opens the chat. */
export interface CardView { key: string; href: string; accent: string; icon: string; label: string; age: string; summary: string; detail: string; button: string }

export function RichCard({ card, onDismiss }: { card: CardView; onDismiss: () => void }) {
  return (
    <li class="rich-wrap">
      <div class="rich" style={{ background: ACCENTS[card.accent] }}>
        <a class="rich-main" href={card.href}>
          <span class="rich-kicker"><Icon name={card.icon} size={14} card />{`${card.label} · ${card.age}`}</span>
          <span class="rich-summary">{card.summary}</span>
          {card.detail && <span class="rich-detail">{card.detail}</span>}
        </a>
        <a class="rich-btn" href={card.href} style={{ color: ACCENTS[card.accent] }}>{card.button || "Open"}</a>
        <button type="button" class="card-x" aria-label={`Dismiss ${card.label}`} title="Dismiss" onClick={onDismiss}>✕</button>
      </div>
    </li>
  );
}

/** The needs-you banner (Android's item_banner.xml): the one chat waiting on the person, above the list. */
export function Banner({ href, accent, kicker, title, sub, button, onDismiss }: {
  href: string; accent?: string; kicker: string; title: string; sub: string; button: string; onDismiss: () => void;
}) {
  const fill = accent ? ACCENTS[accent] : undefined;
  return (
    <li class="rich-wrap">
      <div class="banner" style={fill ? { background: fill } : undefined}>
        <a class="banner-main" href={href}>
          <span class="banner-kicker">{kicker}</span>
          <span class="banner-title">{title}</span>
          {sub && <span class="banner-sub">{sub}</span>}
        </a>
        <a class="banner-btn" href={href} style={fill ? { color: fill } : undefined}>{button}</a>
        <button type="button" class="card-x" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}>✕</button>
      </div>
    </li>
  );
}
