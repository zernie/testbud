/**
 * The words "Fix first" prints (`src/audit-fix-brief.ts`): a fix says WHO it
 * is about as a count and a kind (agents, skills), never "units", and never
 * the leg jargon of the full message; a scope prefix goes only when the bare
 * names stay apart; a tool-name note or a dead tool name names the agent,
 * the tool and its replacement.
 */
import { describe, expect, it } from "vitest";
import {
  bareNames,
  termBrief,
  trifectaBrief,
  unitCount,
  type UnitKind,
} from "./audit-fix-brief.js";
import { describeFix } from "./core/trifecta-fix.js";
import {
  FULL_LEGS,
  legToolsIn,
  TITLED_TRIFECTA_FIXES,
} from "./testing/trifecta-fixes.test-support.js";

describe("unitCount says the kind, not units", () => {
  it.each<[readonly UnitKind[], string]>([
    [["subagent"], "1 agent"],
    [["subagent", "subagent"], "2 agents"],
    [["skill"], "1 skill"],
    [["skill", "subagent"], "2 skills and agents"],
  ])("%j → %s", (kinds, said) => {
    // Guards: "units" (or a wrong kind) reaching the first screen.
    expect(unitCount(kinds)).toBe(said);
  });
});

const WEB = { private: ["Read"], untrusted: ["WebFetch"], exfil: ["Bash"] };

describe("a trifecta fix reads as a plain sentence", () => {
  it.each(TITLED_TRIFECTA_FIXES)("%s", (_title, fix) => {
    const kinds: readonly UnitKind[] = ["subagent", "subagent", "subagent"];
    const { edit } = describeFix(fix, FULL_LEGS);
    const names = ["a", "b", "c"];
    const b = trifectaBrief({ names, kinds, fix, legs: FULL_LEGS, edit });
    // Guards: WHO is the count and the kind, first.
    expect(b.problem.startsWith("3 agents ")).toBe(true);
    // Guards: the full message's leg jargon leaking into the short form.
    expect(b.problem).not.toMatch(/\bunits?\b|takes? in untrusted|read \(/);
    // Guards: testbud#1686, a second place that writes edits of its own.
    expect(b.edit).toBe(edit);
    expect(legToolsIn(b.edit ?? "", FULL_LEGS)).toEqual([]);
  });

  it("agrees with one unit", () => {
    const b = trifectaBrief({
      names: ["a"],
      kinds: ["skill"],
      fix: { kind: "declare-tools" },
      legs: WEB,
      edit: null,
    });
    // Guards: "1 skill inherit … they have" (no agreement with one unit).
    expect(b.problem).toMatch(/^1 skill inherits .* it has /);
  });
});

describe("bareNames drops a scope only when the bare names stay apart", () => {
  it("drops it when every bare name is unique", () => {
    // Guards: a scope prefix spending the screen when it tells nothing apart.
    expect(bareNames(["crypto:a", "crypto:b"])).toEqual(["a", "b"]);
  });
  it("keeps every scope when two bare names collide", () => {
    // Guards: two different agents printed as the same name.
    expect(bareNames(["x:review", "y:review"])).toEqual([
      "x:review",
      "y:review",
    ]);
  });
});

describe("a tool-name note names the agent, the tool and the replacement", () => {
  it("a retired tool with a replacement", () => {
    const b = termBrief({
      term: {
        unit: "team:meta",
        tool: "Old",
        verdict: "retired",
        replacedBy: "New",
      },
      units: ["team:meta"],
    });
    expect(b.problem).toContain("meta");
    expect(b.problem).toContain('"Old"');
    // Guards: the replacement lost from the short form.
    expect(b.edit).toBe('use "New"');
  });
  it("many agents are counted and listed", () => {
    const b = termBrief({
      term: { unit: "a", tool: "Old", verdict: "retired" },
      units: ["a", "b"],
    });
    expect(b.problem.startsWith("2 subagents ask")).toBe(true);
    expect(b.names).toEqual(["a", "b"]);
    expect(b.edit).toBe("remove it");
  });
});

describe("a trifecta brief names the tools the finding names", () => {
  it("names an MCP intake rather than calling it browsing", () => {
    const legs = {
      private: ["Read"],
      untrusted: ["mcp__github__get_issue"],
      exfil: ["mcp__slack__post_message"],
    };
    const b = trifectaBrief({
      names: ["a"],
      kinds: ["subagent"],
      fix: { kind: "remove-a-tool" },
      legs,
      edit: null,
    });
    // Guards: a capability the agent lacks ("browse the web") stated as fact (Codex on #1218).
    expect(b.problem).not.toMatch(/browse/);
    expect(b.problem).toContain("mcp__github__get_issue");
  });
});
