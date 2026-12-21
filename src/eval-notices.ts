/**
 * The eval engine's messages as {@link Notice} data: what each says, and how
 * the reader is shown it (annotated, a log line, a caveat). Pure. The engine
 * hands each to its injected `notify` where it arises; the root's printer is
 * the only code that knows the channel.
 */
import type { Notice } from "./core/notice.js";
import { servedReplayLines, servedReplayNotes } from "./eval-lock-served.js";
import { replayNotes } from "./eval-lock-tracked.js";
import type { EvalLock } from "./eval-lock.js";
import { specReplayNotes } from "./eval-spec-lock.js";

/** A message about the eval lock the reader must not miss: a warning annotation on Actions. */
export const lockWarning = (text: string): Notice => ({
  kind: "annotated",
  level: "warning",
  text,
});

/** What the eval lock did: a notice annotation on Actions. */
export const lockNote = (text: string): Notice => ({
  kind: "annotated",
  level: "notice",
  text,
});

/** A line of the run's log, on stderr. */
export const logLine = (text: string): Notice => ({ kind: "log", text });

/** That replaying or recording on a floating model alias hides drift. */
export const floatingModelNotice = (model: string): Notice =>
  lockWarning(
    `testbud: eval cache is on but the model "${model}" is a floating alias — ` +
      `a replay can serve a result computed against a since-changed model, hiding ` +
      `drift. Pin a dated id (e.g. ...-20251001) for honest replay.`,
  );

/** What a replayed lock cannot see, as warnings, then which models served it. */
export function replayNotices(name: string, lock: EvalLock): readonly Notice[] {
  return [
    ...[
      ...replayNotes(name, lock),
      ...specReplayNotes(name, lock),
      ...servedReplayNotes(name, lock),
    ].map(lockWarning),
    ...servedReplayLines(name, lock).map(lockNote),
  ];
}

/** The caveat on a trigger rate a driver flags EXPERIMENTAL. */
export const driverCaveat = (
  harness: string | undefined,
  why: string,
): Notice => ({
  kind: "caveat",
  text: `⚠ EXPERIMENTAL trigger-rate on ${harness ?? "?"}: ${why}`,
});
