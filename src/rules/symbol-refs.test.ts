/**
 * `symbol-refs` as a rule module: a missing symbol fires, an unloadable grammar is
 * not checked.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { symbolRefs } from "./symbol-refs.js";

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
type Mark = Awaited<ReturnType<Text["symbols"]>>[number];
const found = (...marks: readonly Mark[]) =>
  symbolRefs.findings(
    repo({
      instructionFiles: () => [file({ symbols: () => Promise.resolve(marks) })],
    }),
  );

describe("symbol-refs", () => {
  it("fires at the line of a symbol its file does not define", async () => {
    const dead = { kind: "dead", line: 2, names: "a.ts#b", why: "not there" };
    await expect(found({ ...dead, kind: "dead" })).resolves.toEqual([
      expect.objectContaining({
        kind: "finding",
        path: "CLAUDE.md",
        line: 2,
        message: "not there",
      }),
    ]);
  });

  it("never reads an unchecked file as a verdict", async () => {
    await expect(
      found({
        kind: "not-checked",
        line: 4,
        names: "a.rs#b",
        why: "no grammar",
      }),
    ).resolves.toEqual([
      {
        kind: "not-checked",
        path: "CLAUDE.md",
        line: 4,
        message: "no grammar",
      },
    ]);
  });

  it("is silent on a symbol that is there", async () => {
    await expect(
      found({ kind: "resolves", line: 1, names: "a.ts#b" }),
    ).resolves.toEqual([]);
  });
});
