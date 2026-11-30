/** The settings sheet's rules (MainSettings.kt). Pure, tested in test/settings.test.ts. */
import type { Defaults, DefaultsPatch } from "./api.ts";

export interface Edits { backend: string; models: Record<string, string>; prompt: string }

/** Only what changed, so saving one setting never rewrites or blanks another. Null: nothing to save. */
export function defaultsPatch(saved: Defaults, edits: Edits): DefaultsPatch | null {
  const patch: DefaultsPatch = {};
  if (edits.backend !== saved.defaultBackend) patch.defaultBackend = edits.backend;
  const models = Object.entries(edits.models).filter(([backend, model]) => model !== (saved.defaultModels[backend] ?? ""));
  if (models.length) patch.defaultModels = Object.fromEntries(models);
  if (edits.prompt !== saved.systemPrompt) patch.systemPrompt = edits.prompt;
  return Object.keys(patch).length ? patch : null;
}

const STEPS = [0, 80_000, 100_000, 150_000, 200_000, 500_000];
export const compactLabel = (n: number): string => (n === 0 ? "Default" : n % 1000 ? `${n} tokens` : `${n / 1000}k tokens`);
/** The phone's choices, plus whatever is set now if it is something else. */
export const compactChoices = (current: number): number[] => (STEPS.includes(current) ? STEPS : [...STEPS, current].sort((a, b) => a - b));

const KEEP = [3, 7, 30, 90, 0];
/** Retention in days; 0 = never deleted. */
export const keepLabel = (days: number): string => (days === 0 ? "Never" : `${days} days`);
/** The offered periods, plus whatever is set now if it is something else; Never last. */
export const keepChoices = (current: number): number[] => (KEEP.includes(current) ? KEEP : [...KEEP, current].sort((a, b) => (a || Infinity) - (b || Infinity)));
/** Whether going from one period to the other deletes files that were being kept. */
export const keepsLess = (from: number, to: number): boolean => (to || Infinity) < (from || Infinity);
