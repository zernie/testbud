/**
 * `subagent-tool-contract` as a rule module: which copies of a wrong name are
 * one mistake, and what each verdict tells the reader to do. Which names reach
 * a subagent is the dialect's (`../core/vocabulary.test.ts`).
 */
import { describe, expect, it } from "vitest";

import type { ScanInput, ToolNameIssue } from "../core/rule.js";
import { ruleInput } from "../testing/rule-input.test-support.js";
import { findingsOf } from "../core/apply-rules.js";
import { subagentToolContract } from "./subagent-tool-contract.js";

const READS = ["reads-it"] as const;
const issue = (over: Partial<ToolNameIssue> = {}) => ({
  tool: "Bassh",
  verdict: "unrecognised" as const,
  suggestion: null,
  message: "the long message",
  harnesses: READS,
  ...over,
});
const agent = (
  name: string,
  ...toolIssues: ScanInput["agents"][number]["toolIssues"]
): ScanInput["agents"][number] => ({
  name,
  path: `agents/${name}.md`,
  toolIssues,
  disallowedToolIssues: [],
  mcpToolIssues: [],
  harnesses: READS,
});
const found = (...agents: ScanInput["agents"]) =>
  findingsOf(subagentToolContract, ruleInput({ agents }));

describe("subagent-tool-contract", () => {
  it("each agent that lists a wrong name is a finding; copies of one name are one mistake", () => {
    const all = found(
      agent("a", issue({ tool: "Reed" })),
      agent("b", issue({ tool: "Reed" }), issue({ tool: "Wriet" })),
    );
    // Guards: a file with the mistake left out, or one name charged once per agent (#1100).
    expect(all.map((f) => [f.path, f.mistake])).toEqual([
      ["agents/a.md", "Reed"],
      ["agents/b.md", "Reed"],
      ["agents/b.md", "Wriet"],
    ]);
  });

  it("a typo gets its near match as the edit, the agent called by its bare name", () => {
    const [f] = found(agent("review:bot", issue({ suggestion: "Bash" })));
    // Guards: the long message reaching the first screen instead of a short form.
    expect(f?.brief).toEqual({
      problem: 'subagent bot asks for "Bassh", which is not a real tool',
      edit: 'use "Bash"',
    });
    expect(f?.fix?.edit).toContain('change the tool "Bassh" to "Bash"');
  });

  it.each([
    ["withheld", {}, "remove it"],
    ["retired", {}, "remove it"],
    ["retired", { replacedBy: "Task" }, 'use "Task"'],
    ["unrecognised", {}, "remove it"],
  ] as const)("a %s name with %o: %s", (verdict, over, edit) => {
    const [f] = found(agent("a", issue({ verdict, ...over })));
    // Guards: a replacement invented for a name with no near match.
    expect(f?.brief?.edit).toBe(edit);
    expect(f?.fix?.edit).toContain("remove or correct the tool");
  });
});
