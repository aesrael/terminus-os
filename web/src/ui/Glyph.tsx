/** Line icons from the Android drawables (ic_echo, ic_stop, ic_attach_*). */
const PATHS: Record<string, string> = {
  echo: "M4,10v4 M8,7v10 M12,4v16 M16,7v10 M20,10v4",
  stop: "M7,7h10v10H7z",
  camera: "M14.5,4h-5L7,7H4a2,2 0,0,0 -2,2v9a2,2 0,0,0 2,2h16a2,2 0,0,0 2,-2V9a2,2 0,0,0 -2,-2h-3l-2.5,-3zM9,13a3,3 0,1,0 6,0a3,3 0,1,0 -6,0",
  photo: "M5,3h14a2,2 0,0,1 2,2v14a2,2 0,0,1 -2,2H5a2,2 0,0,1 -2,-2V5a2,2 0,0,1 2,-2zM7,9a2,2 0,1,0 4,0a2,2 0,1,0 -4,0M21,15l-3.09,-3.09a2,2 0,0,0 -2.82,0L6,21",
  file: "M21.44,11.05l-9.19,9.19a6,6 0,0,1 -8.49,-8.49l8.57,-8.57a4,4 0,1,1 5.66,5.66l-8.59,8.57a2,2 0,0,1 -2.83,-2.83l8.49,-8.48",
  goal: "M2,12a10,10 0,1,0 20,0a10,10 0,1,0 -20,0M6,12a6,6 0,1,0 12,0a6,6 0,1,0 -12,0M10,12a2,2 0,1,0 4,0a2,2 0,1,0 -4,0",
};

export function Glyph({ name }: { name: keyof typeof PATHS }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={PATHS[name]} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>;
}
