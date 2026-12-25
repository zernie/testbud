/**
 * The counts of a repository several harnesses read (vitest, unit tier, nothing
 * spawned): taken from the merged lists, never added up, and a file
 * several of them reach is tested once.
 */
import { describe, expect, it } from "vitest";

import { countsOf, type CountedLists } from "./scan-counts.js";
import { mergeCounted } from "./scan-merge-counts.js";
import type { RealFiles } from "./same-file.js";
import { ordersOf } from "./testing/shared-repo.test-support.js";

/** `link/…` leads to `real/…`. */
const FILES: RealFiles = {
  real: (path) => path.replace("link/", "real/"),
  linked: (path) => path.startsWith("link/"),
  paths: (path) => [path],
};
const NOTHING: CountedLists = {
  commands: [],
  outputStyles: "not-supported",
  surfaces: [],
  imports: [],
  notes: {},
};

/** The counts of three harnesses' lists, in every order they can be read in. */
const countsUnder = (
  lists: readonly [CountedLists, CountedLists, CountedLists],
) =>
  ordersOf([
    { harness: "a", item: lists[0] },
    { harness: "b", item: lists[1] },
    { harness: "c", item: lists[2] },
  ]).map((order) => countsOf(mergeCounted(FILES, order)));

const surface = (path: string, tested: boolean) =>
  ({
    kind: "skill",
    path,
    evidence: tested ? "colocated" : null,
    harnessTested: tested,
    evaluated: tested,
  }) as const satisfies CountedLists["surfaces"][number];

describe("the counts of three harnesses", () => {
  it("count a command two of them reach once, and a copy again", () => {
    // Guards: a shared folder of commands counted once per harness.
    const counts = countsUnder([
      { ...NOTHING, commands: [{ path: "real/ship.md" }] },
      { ...NOTHING, commands: [{ path: "link/ship.md" }] },
      { ...NOTHING, commands: [{ path: "copy/ship.md" }] },
    ]);
    for (const c of counts) expect(c.commands).toBe(2);
  });

  it("count output styles of the harnesses that have them", () => {
    // Guards: one harness without the surface erasing another's files.
    const counts = countsUnder([
      { ...NOTHING, outputStyles: ["real/terse.md"] },
      NOTHING,
      { ...NOTHING, outputStyles: ["link/terse.md"] },
    ]);
    for (const c of counts) expect(c.outputStyles).toBe(1);
    for (const c of countsUnder([NOTHING, NOTHING, NOTHING]))
      expect(c.outputStyles).toBe("not-supported");
  });

  it("call a linked surface tested when a test is found by one path to it", () => {
    // Guards: the one test beside the real file not counting for the link.
    const tested = { ...NOTHING, surfaces: [surface("real/SKILL.md", true)] };
    const untested = {
      ...NOTHING,
      surfaces: [surface("link/SKILL.md", false)],
    };
    const counts = (lists: Parameters<typeof countsUnder>[0]) =>
      countsUnder(lists).map((c) => [
        c.untested,
        c.untestedHarness,
        c.unevaluated,
      ]);
    for (const c of counts([tested, untested, untested]))
      expect(c).toEqual([0, 0, 0]);
    for (const c of counts([untested, NOTHING, untested]))
      expect(c).toEqual([1, 1, 1]);
  });
});
