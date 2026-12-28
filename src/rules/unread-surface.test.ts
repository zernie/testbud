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
  documentedCommands: () => ({ commands: [], project: {} }),
  unclaimedSurfaces,
  declaredHooks: [],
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
      message:
        "testbud does not know which agent reads them (your agents: one, two).",
      harnesses: ["one", "two"],
    });
    // Guards: a folder a known harness reads told as one nobody knows.
    expect(said({ readBy: ["three"] })?.message).toContain(
      "none of your agents (one, two) reads them.",
    );
    // Guards: a subagent called by the detector's word for it, and "1 skills".
    expect(said({ kind: "agent", files: [".x/agents/a.md"] })?.subject).toBe(
      "1 subagent",
    );
  });

  it("offers listing the harness that reads the folder, and moving it", () => {
    const message = said({ readBy: ["three"], homes: ["h/skills"] })?.message;
    // Guards: a list of the new harness alone, which drops the run's own.
    expect(message).toContain("three beside one, two to `harnesses`");
    expect(message).toContain("`h/skills/`");
  });

  it("offers a root only where no known harness reads the folder", () => {
    const declare = { harness: "one", root: ".x" };
    // Guards: a pasted `harnesses` key that drops the run's other harness.
    expect(said({ declare })?.message).toContain(
      '{"harnesses":{"one":{"roots":[".x"]},"two":{}}}',
    );
    // Guards: a root offered beside the harness that loads the folder itself.
    expect(said({ declare, readBy: ["three"] })?.message).not.toContain(
      "roots",
    );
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
