/**
 * The eval engine's messages as notices (`./eval-notices.ts`): which level
 * each one carries, so the printer shows it as it was always shown.
 */
import { expect, test } from "vitest";

import {
  driverCaveat,
  floatingModelNotice,
  lockNote,
  lockWarning,
  logLine,
} from "./eval-notices.js";

test("lock messages are annotated: a warning the reader must not miss, a note of what the lock did", () => {
  // Guards: on Actions both become annotations, at the level a reader filters on.
  expect(lockWarning("w")).toEqual({
    kind: "annotated",
    level: "warning",
    text: "w",
  });
  expect(lockNote("n")).toEqual({
    kind: "annotated",
    level: "notice",
    text: "n",
  });
  // Guards: a log line is never annotated.
  expect(logLine("l")).toEqual({ kind: "log", text: "l" });
});

test("a floating alias is a lock warning naming the model", () => {
  const n = floatingModelNotice("sonnet");
  // Guards: the drift warning is warning-level and names the alias it is about.
  expect(n).toMatchObject({ kind: "annotated", level: "warning" });
  expect(n.text).toContain('"sonnet"');
});

test.each([
  ["a-harness", "a-harness"],
  [undefined, "?"],
])("a driver caveat on %s names %s", (harness, shown) => {
  const n = driverCaveat(harness, "why");
  // Guards: a caveat goes to stderr on every machine, naming the harness or "?" when none is known.
  expect(n.kind).toBe("caveat");
  expect(n.text).toContain(`on ${shown}: why`);
});
