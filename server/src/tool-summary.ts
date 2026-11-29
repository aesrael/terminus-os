/** One-line summary of a tool input for step rows (pure, unit-tested):
 *  command strings verbatim (truncated), file ops by path, reason text.
 *  Never secret values — inputs here are commands/paths, and the caller
 *  truncates. Unknown shapes yield "". */
export function summarizeToolInput(input: unknown): string {
  if (typeof input === "string") return input.trim();
  if (!input || typeof input !== "object") return "";
  const r = input as Record<string, unknown>;
  for (const k of ["command", "cmd", "path", "file", "reason", "description"]) {
    const v = r[k];
    if (typeof v === "string" && v.trim()) return v.trim().replace(/\s+/g, " ");
  }
  if (Array.isArray(r.fileChanges)) {
    const paths = (r.fileChanges as Array<Record<string, unknown>>)
      .map((f) => (typeof f.path === "string" ? f.path : typeof f.newPath === "string" ? f.newPath : ""))
      .filter(Boolean)
      .slice(0, 3);
    if (paths.length) return paths.join(", ");
  }
  return "";
}
