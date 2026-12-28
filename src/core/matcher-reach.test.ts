/**
 * Would the harness spawn this hook for this tool? What each real program does
 * with a matcher is the table in `src/hook-matcher-delivery.test.ts`; here are
 * the answers that hold on every harness.
 */
import { expect, it } from "vitest";

import { sharedSuite } from "../testing/harnesses.test-support.js";
import { hookMatcherReach, type MatcherReach } from "./matcher-reach.js";

const ROWS: readonly (readonly [string | null, string, MatcherReach])[] = [
  ["Bash", "Bash", "selects"],
  ["Edit", "Bash", "misses"],
  // A part of a name, which a regex would find.
  ["rit", "Write", "misses"],
  ["Edit|Write", "Write", "selects"],
  ["Edit|Write", "Bash", "misses"],
  ["Ba.h", "Bash", "selects"],
  [null, "Bash", "selects"],
  ["", "Bash", "selects"],
  ["*", "Bash", "selects"],
  [".*", "Bash", "selects"],
  // Guards: a guard scored for calls it never saw. Neither program runs it.
  ["**", "Bash", "uncompilable"],
  ["Bash(", "Bash", "uncompilable"],
];

sharedSuite("hookMatcherReach", ({ dialect }) => {
  it.each(ROWS)("%j on %s: %s", (matcher, tool, reach) => {
    expect(hookMatcherReach(matcher, tool, dialect)).toBe(reach);
  });

  it("claims nothing against syntax this Node cannot compile", () => {
    // Both programs run it on Bash; Node 22 refuses to compile it.
    expect(["selects", "unread"]).toContain(
      hookMatcherReach("(?i:bash)", "Bash", dialect),
    );
  });
});
