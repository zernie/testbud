/**
 * `describeFix` turns the detector's decision into the one line a person
 * reads. The contract, never the wording: every kind renders one line of at
 * most 160 characters, names the field that decides it, never tells the reader
 * to take a tool away (testbud#1686), and no two kinds read the same.
 */
import { describe, expect, it } from "vitest";
import {
  EVERY_TRIFECTA_FIX,
  FULL_LEGS as legs,
  legToolsIn,
  TITLED_TRIFECTA_FIXES,
} from "../testing/trifecta-fixes.test-support.js";
import { fixLine } from "./finding-groups.js";
import {
  describeFix,
  sharedBySession,
  type TrifectaFix,
} from "./trifecta-fix.js";

/** An order to take something away, in the words the old advice used. */
const TAKES_AWAY = /\b(remove|drop|deny|disallow|list only|fence the)\b/i;

const line = (fix: TrifectaFix) => fixLine(describeFix(fix, legs));

describe("describeFix", () => {
  it.each(TITLED_TRIFECTA_FIXES)("%s is one short line", (_title, fix) => {
    expect(line(fix).length).toBeLessThanOrEqual(160);
    expect(line(fix)).not.toMatch(/\n/);
    // Guards: a fact with no word on which line of the file decides it.
    expect(describeFix(fix, legs).problem).toMatch(/tools:/);
  });

  it.each(TITLED_TRIFECTA_FIXES)("%s takes no tool away", (_title, fix) => {
    // Guards: testbud#1686, advice to give up a tool the unit's own steps run.
    expect(legToolsIn(describeFix(fix, legs).edit ?? "", legs)).toEqual([]);
    expect(line(fix)).not.toMatch(TAKES_AWAY);
  });

  it("names the data of the unit it is about", () => {
    const shows = (fix: TrifectaFix, part: string) => {
      expect(line(fix)).toContain(part);
    };
    shows({ kind: "remove-shell", shell: "Bash" }, "Bash");
    shows({ kind: "remove-a-tool" }, "WebFetch");
    shows({ kind: "drop-pre-approval", tools: ["Bash"] }, "Bash");
    const narrowed = {
      kind: "narrowed-still-counts",
      grants: ["Bash(node x)"],
      shell: "Bash",
    } as const;
    shows(narrowed, "Bash(node x)");
    const holds = { agent: "a", path: "agents/a.md" };
    shows({ kind: "fork-agent-holds", ...holds }, "agents/a.md");
    shows({ kind: "fork-agent-open", agent: "a", why: "spawns" }, "`a`");
  });

  it("no two fixes read the same", () => {
    const lines = EVERY_TRIFECTA_FIX.map(line);
    expect(new Set(lines).size).toBe(lines.length);
  });
});

describe("sharedBySession", () => {
  it("says how many units inherit it and which lines are missing, and no edit", () => {
    const { problem, edit } = sharedBySession(3);
    expect(problem).toMatch(/^3 /);
    expect(problem).toContain("`disallowed-tools:`");
    expect(problem).toContain("`tools:`");
    // Guards: testbud#1686, every skill of a repository told to deny its tools.
    expect(edit).toBeNull();
    expect(problem).not.toMatch(TAKES_AWAY);
  });
});
