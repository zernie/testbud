/**
 * `terminalPrinter` (`./terminal.io.ts`): the report and each notice reach
 * the console call `lineOf` names.
 */
import { afterEach, expect, test, vi } from "vitest";

import type { Notice } from "../core/notice.js";
import { terminalPrinter } from "./terminal.io.js";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Every console call and stderr write, spied quietly. */
function spies() {
  const quiet = (): undefined => undefined;
  return {
    log: vi.spyOn(console, "log").mockImplementation(quiet),
    warn: vi.spyOn(console, "warn").mockImplementation(quiet),
    error: vi.spyOn(console, "error").mockImplementation(quiet),
    stderr: vi.spyOn(process.stderr, "write").mockImplementation(() => true),
  };
}

test("the report goes to console.log", () => {
  const s = spies();
  terminalPrinter("none").say("report");
  // Guards: the run's own output is stdout, whatever the annotations.
  expect(s.log).toHaveBeenCalledWith("report");
});

test.each([
  [{ kind: "annotated", level: "notice", text: "n" }, "log", "::notice::n"],
  [{ kind: "annotated", level: "warning", text: "w" }, "log", "::warning::w"],
  [{ kind: "log", text: "l" }, "error", "l"],
  [{ kind: "warning", text: "p" }, "warn", "p"],
  [{ kind: "caveat", text: "c" }, "stderr", "c\n"],
] as const)(
  "%o reaches console.%s on Actions",
  (notice: Notice, sink, printed) => {
    const s = spies();
    terminalPrinter("github").notify(notice);
    // Guards: each sink is the one call that prints, with the line lineOf made.
    expect(s[sink]).toHaveBeenCalledWith(printed);
    const others = (["log", "warn", "error", "stderr"] as const).filter(
      (k) => k !== sink,
    );
    for (const k of others) expect(s[k]).not.toHaveBeenCalled();
  },
);

test("a warning notice off Actions is console.warn", () => {
  const s = spies();
  terminalPrinter("none").notify({
    kind: "annotated",
    level: "warning",
    text: "w",
  });
  // Guards: the plain path keeps the call a reader saw before notices were data.
  expect(s.warn).toHaveBeenCalledWith("w");
});
