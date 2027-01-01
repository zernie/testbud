/**
 * What a rule asked once reads, with every fact refusing to be read: a rule's
 * test names the facts the rule is about, and a rule that reads another fails.
 */
import type { RepoFacts } from "../core/rule.js";

/** A fact the test did not hand out. */
export const unasked = (): never => {
  throw new Error("this rule does not read it");
};

/** Facts none of which may be read, with `over` in place. */
export const repoFacts = (over: Partial<RepoFacts> = {}): RepoFacts => ({
  loadedAfterLaunch: unasked,
  specs: unasked,
  instructionFiles: unasked,
  docs: unasked,
  quotedCalls: unasked,
  unparsedMcpConfigs: unasked,
  untested: unasked,
  alwaysLoaded: unasked,
  linterRules: unasked,
  scripts: unasked,
  ...over,
});

type InstructionText = ReturnType<RepoFacts["instructionFiles"]>[number];

/** An instruction file by hand that marks nothing, with `over` in place. */
export const instructionText = (
  over: Partial<InstructionText> = {},
): InstructionText => ({
  path: "CLAUDE.md",
  surface: "instruction",
  text: "# Rules\n",
  spec: { kind: "not-owed" },
  marks: () => [],
  symbols: () => Promise.resolve([]),
  mcpTools: () => [],
  ...over,
});
