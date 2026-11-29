// Generated from android/app/src/main/res/drawable/ic_*.xml and RichCard.kt ICONS: the same pathData.
// Every icon is a 24×24 line drawing: stroke currentColor, width 2, round caps and joins, no fill.

/** Header and bottom-nav icons (ic_bell, ic_search, ic_plus, ic_gear, ic_echo, ic_notes, ic_chat, ic_artifacts, ic_pulse). */
export const NAV_ICONS = {
  bell: "<path d=\"M6,9a6,6 0,0 1,12 0c0,5 2,6 2,6L4,15c0,0 2,-1 2,-6zM10,19a2,2 0,0 0,4 0\"/>",
  search: "<path d=\"M11,5a6,6 0,1,0 0,12a6,6 0,0,0 0,-12zM16,16l4,4\"/>",
  plus: "<path d=\"M12,5v14M5,12h14\"/>",
  gear: "<path d=\"M12,8.5A3.5,3.5 0,1,0 12,15.5A3.5,3.5 0,1,0 12,8.5zM19,12a7,7 0,0,0 -0.1,-1.2l2,-1.5l-2,-3.4l-2.3,1a7,7 0,0,0 -2,-1.2L14.2,3L9.8,3L9.4,5.7a7,7 0,0,0 -2,1.2l-2.3,-1l-2,3.4l2,1.5a7,7 0,0,0 0,2.4l-2,1.5l2,3.4l2.3,-1a7,7 0,0,0 2,1.2l0.4,2.7l4.4,0l0.4,-2.7a7,7 0,0,0 2,-1.2l2.3,1l2,-3.4l-2,-1.5A7,7 0,0,0 19,12z\"/>",
  echo: "<path d=\"M4,10v4 M8,7v10 M12,4v16 M16,7v10 M20,10v4\"/>",
  notes: "<path d=\"M12,5C10,3.5 7,3 4,3v14c3,0 6,0.5 8,2c2,-1.5 5,-2 8,-2L20,3c-3,0 -6,0.5 -8,2zM12,5v14\"/>",
  chat: "<path d=\"M4,5h16v10h-9l-4,4v-4H4z\"/><path d=\"M8,9h8M8,12.5h5\"/>",
  artifacts: "<path d=\"M4,4h6v6H4z M14,4h6v6h-6z M4,14h6v6H4z M14,14h6v6h-6z\"/>",
  pulse: "<path d=\"M3,12h4l2.5,-6 5,12 2.5,-6h4\"/>",
} as const;

/** Rich-card icons (RichCard.kt ICONS): the markup of each icon, as the list card draws it. */
export const CARD_ICONS: Record<string, string> = {
  bell: "<path d=\"M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8\"/><path d=\"M10.3 21a1.94 1.94 0 0 0 3.4 0\"/>",
  calendar: "<rect x=\"3\" y=\"4\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M16 2v4M8 2v4M3 10h18\"/>",
  check: "<path d=\"M20 6 9 17l-5-5\"/>",
  alert: "<path d=\"M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z\"/><path d=\"M12 9v4M12 17h.01\"/>",
  info: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 16v-4M12 8h.01\"/>",
  clock: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 6v6l4 2\"/>",
  note: "<path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"/><path d=\"M14 2v6h6M16 13H8M16 17H8\"/>",
  sparkle: "<path d=\"M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z\"/>",
  truck: "<path d=\"M14 17V5H2v12h2M14 9h4l4 4v4h-2M9 17h6\"/><circle cx=\"6.5\" cy=\"17.5\" r=\"2\"/><circle cx=\"17.5\" cy=\"17.5\" r=\"2\"/>",
  plane: "<path d=\"M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z\"/>",
  heart: "<path d=\"M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z\"/>",
  sun: "<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"/>",
  shield: "<path d=\"M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z\"/>",
  link: "<path d=\"M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7\"/><path d=\"M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7\"/>",
};
