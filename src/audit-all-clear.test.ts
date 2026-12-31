/**
 * A hook event testbud does not know (`src/audit-all-clear.ts`,
 * `src/audit-fix-first.ts`): it is said once, under the rings, and never takes
 * a Fix-first slot, because the gap may be testbud's and there is no edit to
 * offer. A name near a real event keeps its slot: there the edit is known.
 */
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { coverageOf, underRingLines } from "./audit-all-clear.js";
import { wiringResolved } from "./audit-wiring-claim.js";
import { fixSlots } from "./audit-fix-first.js";
import { auditScore } from "./audit-score.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { GradedView } from "./core/apply-rules.js";
import { diskView } from "./host/disk-view.io.js";
import { plain } from "./term-render.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { fixtureDir } from "./testing/plugin-dir.test-support.js";
import { scanOne } from "./testing/scan-one.test-support.js";
import type { ScanReport } from "./scan.js";
import { graded } from "./testing/graded.test-support.js";
import { FINDINGS, reportWith } from "./score-fixtures.test-support.js";

const echo = [{ hooks: [{ type: "command", command: "echo hi" }] }];

/** The audit's scan of a plugin whose hooks file registers `events`. */
function scanWith(
  adapter: HarnessAdapter,
  events: readonly string[],
): GradedView<ScanReport> {
  const entry = adapter.layout.hookFiles?.[0];
  if (entry?.kind !== "file") throw new Error("no hooks file on this harness");
  const dir = mkdtempSync(join(tmpdir(), "testbud-all-clear-"));
  try {
    fixtureDir(dir, adapter.layout);
    mkdirSync(dirname(join(dir, entry.path)), { recursive: true });
    writeFileSync(
      join(dir, entry.path),
      JSON.stringify({
        hooks: Object.fromEntries(events.map((e) => [e, echo])),
      }),
    );
    return graded(scanOne(diskView(dir), adapter));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const slotsText = (r: GradedView<ScanReport>): string =>
  JSON.stringify(fixSlots(r, auditScore(r)));
const underRings = (r: GradedView<ScanReport>): string =>
  underRingLines(r, [], plain).join("\n");

sharedSuite("a hook event testbud does not know", (adapter) => {
  it("is named under the rings and takes no Fix-first slot", () => {
    const r = scanWith(adapter, ["BrandNewThing", "SessionStart"]);
    // Guards: "testbud is out of date" printed as the first thing to fix.
    expect(slotsText(r)).not.toContain("BrandNewThing");
    expect(underRings(r)).toContain("BrandNewThing");
  });

  it("takes back the all-clear on its own", () => {
    // No hook at all, so no other line of the audit makes the coverage partial.
    const clean = scanWith(adapter, []);
    const { vocabularyNotes } = scanWith(adapter, ["BrandNewThing"]);
    expect(coverageOf(true, clean)).toBe("full");
    // Guards: an all-clear over an event nothing checked.
    expect(coverageOf(true, { ...clean, vocabularyNotes })).toBe("partial");
  });

  it("near a real event keeps its slot and is not called unknown", () => {
    const r = scanWith(adapter, ["SessionStarted"]);
    expect(slotsText(r)).toContain("SessionStarted");
    expect(underRings(r)).not.toContain("SessionStarted");
  });

  it("is not claimed of an event testbud knows", () => {
    const r = scanWith(adapter, ["SessionStart"]);
    expect(underRings(r)).not.toContain("does not know");
  });
});

sharedSuite("a finding the config keeps out of the grade", (adapter) => {
  const clean = scanWith(adapter, []);
  const leftOut = (findings: number): GradedView<ScanReport> => ({
    ...clean,
    notCounted: [{ rule: "some-rule", how: "overridden", findings }],
  });

  // Guards: an A earned by a switch, with nothing on the screen to say so.
  it("is named under the rings, and no row claims everything resolves", () => {
    expect(underRings(leftOut(2))).toContain("some-rule: 2");
    expect(coverageOf(true, leftOut(2))).toBe("partial");
    expect(wiringResolved(leftOut(2))).not.toContain("all resolve");
  });

  it("says nothing of a rule that is off and would find nothing", () => {
    expect(underRings(leftOut(0))).toBe(underRings(clean));
    expect(wiringResolved(leftOut(0))).toBe(wiringResolved(clean));
  });
});

describe("a finding that is likely right and costs nothing", () => {
  const guessed = (matcher: string) => ({
    event: "PreToolUse",
    matcher,
    kind: "mcp-unlikely",
    message: matcher,
    at: { path: "hooks.json", line: { kind: "line", line: 1 } },
  });
  const r = graded(
    reportWith([{ hookMatcherFindings: [guessed("a"), guessed("b")] }]),
  );

  // Guards: "Nothing broken found" over a hook that looks dead, named nowhere.
  it("is counted by its rule under the rings, and takes back the tick", () => {
    expect(underRings(r)).toMatch(/2 things look wrong, no points taken/);
    expect(coverageOf(true, r)).toBe("said");
  });

  it("is not said of one that costs points, which has its own fix", () => {
    const dead = graded(reportWith([FINDINGS["dead-matcher"](1)]));
    expect(underRings(dead)).not.toContain("looks wrong");
  });
});
