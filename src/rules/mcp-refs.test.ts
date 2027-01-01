/**
 * `mcp-refs` as a rule module: an undeclared server fires, a declared one is not
 * checked, and a broken config says what it cost.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { mcpRefs } from "./mcp-refs.js";

const unasked = (): never => {
  throw new Error("this rule does not ask for that");
};
const repo = (over: Partial<RepoFacts>): RepoFacts => ({
  harnesses: () => ["reads-it"],
  loadedAfterLaunch: unasked,
  specs: unasked,
  instructionFiles: unasked,
  docs: unasked,
  quotedCalls: unasked,
  unparsedMcpConfigs: () => [],
  untested: unasked,
  alwaysLoaded: unasked,
  linterRules: unasked,
  scripts: unasked,
  ...over,
});
type Text = ReturnType<RepoFacts["instructionFiles"]>[number];
const file = (over: Partial<Text> = {}): Text => ({
  path: "CLAUDE.md",
  text: "# Rules\n",
  spec: { kind: "not-owed" },
  marks: () => [],
  symbols: () => Promise.resolve([]),
  mcpTools: () => [],
  ...over,
});
type Mark = ReturnType<Text["mcpTools"]>[number];
const found = (marks: readonly Mark[], unparsed: readonly string[] = []) =>
  mcpRefs.findings(
    repo({
      instructionFiles: () => [
        file({ mcpTools: () => marks }),
        file({ path: "AGENTS.md" }),
      ],
      unparsedMcpConfigs: () => unparsed,
    }),
  );

const live = (line: number): Mark => ({
  kind: "not-checked",
  line,
  names: "real#tool",
  why: "not started",
});

describe("mcp-refs", () => {
  it("fires at the line of a server no file declares", () => {
    expect(
      found([{ kind: "dead", line: 3, names: "ghost#t", why: "undeclared" }]),
    ).toEqual([
      expect.objectContaining({
        kind: "finding",
        path: "CLAUDE.md",
        line: 3,
        message: "undeclared",
      }),
    ]);
  });

  it("says one file's marks left to a live server in one unchecked line", () => {
    // Guards: a mark nobody asked a server about reading as a pass.
    const [one, ...none] = found([live(1), live(5)]);
    expect(none).toEqual([]);
    expect(one).toMatchObject({ kind: "not-checked", line: 1 });
    expect(one?.message).toContain("2 testbud:mcp mark(s)");
    expect(one?.message).toContain("(lines 1, 5)");
    expect(found([live(1)])[0]?.message).not.toContain("lines");
  });

  it("is silent on a mark that resolves, and where there is no mark", () => {
    expect(found([{ kind: "resolves", line: 1, names: "a#b" }])).toEqual([]);
    expect(found([], [".mcp.json"])).toEqual([]);
  });

  it("fires at a config that does not parse, naming the files with marks", () => {
    expect(found([live(1)], [".mcp.json"])).toEqual([
      expect.objectContaining({
        kind: "finding",
        path: ".mcp.json",
        message:
          "The testbud:mcp marks in CLAUDE.md were not checked: .mcp.json does not parse.",
      }),
    ]);
  });
});
