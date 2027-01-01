/**
 * `mcp-refs` as a rule module: an undeclared server fires, a declared one is not
 * checked, and a broken config says what it cost.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import {
  instructionText,
  repoFacts,
} from "../testing/repo-facts.test-support.js";
import { mcpRefs } from "./mcp-refs.js";

type Text = ReturnType<RepoFacts["instructionFiles"]>[number];
type Mark = ReturnType<Text["mcpTools"]>[number];
const found = (marks: readonly Mark[], unparsed: readonly string[] = []) =>
  mcpRefs.findings(
    repoFacts({
      instructionFiles: () => [
        instructionText({ mcpTools: () => marks }),
        instructionText({ path: "AGENTS.md" }),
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

  it("fires at a file whose marks a config that does not parse left unchecked", () => {
    expect(found([live(1)], [".mcp.json"])).toEqual([
      expect.objectContaining({
        kind: "finding",
        path: "CLAUDE.md",
        message:
          "The testbud:mcp marks in CLAUDE.md were not checked: .mcp.json does not parse.",
      }),
    ]);
  });
});
