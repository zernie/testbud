/**
 * `unread-surface` — how one unread folder reads: which ways out it offers, and
 * that a way out is offered only where it works. Which folders are unread is the
 * detector's (`../core/surface-discovery.test.ts`).
 */
import { describe, expect, it } from "vitest";

import type { ScanInput } from "../core/rule.js";
import { unreadSurface } from "./unread-surface.js";

type Unread = ScanInput["unclaimedSurfaces"][number];

const FOLDER: Unread = {
  dir: ".x/skills",
  kind: "skill",
  files: [".x/skills/a/SKILL.md", ".x/skills/b/SKILL.md"],
  readBy: [],
  homes: [],
  harnesses: ["one", "two"],
};
const scanOf = (unclaimedSurfaces: readonly Unread[]): ScanInput => ({
  skills: [],
  instructionImportIssues: [],
  deadReferences: () => [],
  unclaimedSurfaces,
});
const said = (over: Partial<Unread>) =>
  unreadSurface.findings(scanOf([{ ...FOLDER, ...over }]))[0];

describe("unread-surface", () => {
  it("is a nudge, and warns", () => {
    // Guards: a folder of a tool testbud does not know failing a build.
    expect(unreadSurface.defaultSeverity).toBe("warn");
    expect(unreadSurface.group).toBe("nudge");
  });

  it("names the folder, how many it holds and every harness asked", () => {
    // Guards: a way out offered when none works.
    expect(said({})).toEqual({
      kind: "finding",
      path: ".x/skills",
      subject: "2 skills",
      message: "none of your agents (one, two) reads them.",
      harnesses: ["one", "two"],
    });
    // Guards: a subagent called by the detector's word for it, and "1 skills".
    expect(said({ kind: "agent", files: [".x/agents/a.md"] })?.subject).toBe(
      "1 subagent",
    );
  });

  it("offers declaring the harness that reads the folder, and moving it", () => {
    const message = said({ readBy: ["three"], homes: ["h/skills"] })?.message;
    expect(message).toContain("add three to `harnesses` in .testbudrc.json");
    expect(message).toContain("move it to `h/skills/`");
    // Guards: a root offered when no harness would read anything there.
    expect(message).not.toContain("roots");
  });

  it("offers a root, naming the harness only when the run lacks it", () => {
    const at = (inRun: boolean) =>
      said({ declare: { harness: "one", root: ".x", inRun } })?.message;
    // Guards: a pasted `harnesses` key that drops the run's other harness.
    expect(at(true)).toContain(
      '{"harnesses":{"one":{"roots":[".x"]},"two":{}}}',
    );
    expect(at(true)).toContain("`testbud audit .x`");
    // Guards: the audit command run under a harness that reads nothing there.
    expect(at(false)).toContain("`testbud audit .x --harness=one`");
  });

  it("keeps a folder out of the grade where the rule does not fire", () => {
    const kept = { ...FOLDER, dir: ".y/skills" };
    // Guards: a folder the config turned off still costing points.
    expect(
      unreadSurface.scored.narrow(
        scanOf([FOLDER, kept]),
        (path) => path === kept.dir,
      ).unclaimedSurfaces,
    ).toEqual([kept]);
  });
});
