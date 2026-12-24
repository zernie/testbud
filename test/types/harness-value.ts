/**
 * The harness value, as a user's compiler reads it: what `claudeCode`, `codex`
 * and a third party's own function take, and the wrong uses that are type
 * errors, each marked `@ts-expect-error` (removing the check fails this file).
 *
 * Compiled against the BUILT declarations by `npm run test:types`; never run.
 */
import {
  claudeCode,
  type ClaudeCodeOptions,
  type ClaudeCodePermissionMode,
} from "../../dist/entries/harness/claude-code.js";
import { codex, type CodexOptions } from "../../dist/entries/harness/codex.js";
import {
  assertHarness,
  harnessOf,
  type HarnessAdapter,
  type HarnessDefinition,
  type SharedHarnessOptions,
} from "../../dist/entries/harness/kit.js";
import type { Harness } from "../../dist/entries/index.js";

declare const adapter: HarnessAdapter & { readonly harnessTesting: true };

// --- Claude Code ---
const full: ClaudeCodeOptions = {
  tools: ["Read", "Bash"],
  allowedTools: ["Read", "Bash(git *)", "mcp__github__get_issue"],
  permissionMode: "acceptEdits",
  settings: { permissions: { defaultMode: "acceptEdits" } },
  userSettings: { env: { A: "1" } },
  outputStyle: "styles/terse.md",
};
export const harnesses: readonly Harness[] = [
  claudeCode(),
  claudeCode(full),
  // A tool newer than testbud's own list.
  claudeCode({ tools: ["Teleport"] }),
  // An absent answer, passed on as it came.
  claudeCode({ settings: undefined }),
  codex(),
  codex({ settings: { a: 1 }, userSettings: { b: { c: true } } }),
];
export const modes: readonly ClaudeCodePermissionMode[] = ["plan", "manual"];

// @ts-expect-error a tool's name is capitalised
claudeCode({ tools: ["read"] });
// @ts-expect-error an MCP tool is approved in allowedTools, not listed as built in
claudeCode({ tools: ["mcp__github__get_issue"] });
// @ts-expect-error not a permission mode
claudeCode({ permissionMode: "yolo" });
// @ts-expect-error a misspelled option
claudeCode({ allowedTool: ["Read"] });
// @ts-expect-error settings are a record, not the text of a file
claudeCode({ settings: "{}" });

// --- Codex ---
// @ts-expect-error Codex has no list of tools
codex({ tools: ["shell"] });
// @ts-expect-error nor an approval list
codex({ allowedTools: ["Read"] });
// @ts-expect-error nor a permission mode
codex({ permissionMode: "plan" });
// Not an error: TypeScript checks a literal for extra fields, not a variable.
// `codex` refuses it when it runs ("codex has no option").
codex(full);
const both: CodexOptions = { settings: {}, userSettings: {} };
claudeCode(both);

// --- A harness is made, never written ---
// @ts-expect-error a record with the right name is not a harness
export const byHand: Harness = { name: "claude-code" };
// @ts-expect-error nor is the adapter itself
export const theAdapter: Harness = adapter;

// --- A third party's own function ---
interface AcmeOptions extends Pick<
  SharedHarnessOptions<"Grep", "ask" | "go">,
  "tools" | "permissionMode" | "settings"
> {
  readonly tone?: "short" | "long";
}
const readTone = (value: unknown): "short" | "long" => {
  if (value === "short" || value === "long") return value;
  throw new Error('must be "short" or "long"');
};
const definition: HarnessDefinition<AcmeOptions> = {
  options: {
    tools: { name: /^Grep$/, why: "write Grep", reportedAs: {} },
    permissionMode: {
      kind: "passed",
      default: "ask",
      reportedAs: { ask: "ask", go: "go" },
      settingsKey: ["mode"],
    },
    settings: true,
    tone: readTone,
  },
  refuse: ({ tone }, { level, model }) =>
    level === "eval" && model === "acme-0" && tone === "long"
      ? "acme-0 has no long tone"
      : undefined,
};
export const acme: (options?: AcmeOptions) => Harness = harnessOf(
  adapter,
  definition,
);
acme({ tone: "short", tools: ["Grep"], permissionMode: "go" });
// @ts-expect-error not one of the modes acme declares
acme({ permissionMode: "plan" });

declare const readOnly: HarnessAdapter & { readonly harnessTesting: false };
// @ts-expect-error an adapter that cannot run its agent is no harness of a run
harnessOf(readOnly);
const plain: () => Harness = harnessOf(adapter);
// @ts-expect-error a harness with no option of its own takes none
plain({ settings: {} });

export const wrong: readonly HarnessDefinition<AcmeOptions>[] = [
  // @ts-expect-error an option of the interface with no reader
  { options: { ...definition.options, tone: undefined } },
  // @ts-expect-error a shared word read by the adapter's own function
  { options: { ...definition.options, settings: readTone } },
  // @ts-expect-error a reader that returns another type
  { options: { ...definition.options, tone: () => "loud" } },
];
export const missingMode: HarnessDefinition<
  Pick<AcmeOptions, "permissionMode">
> = {
  options: {
    permissionMode: {
      kind: "passed",
      default: "ask",
      // @ts-expect-error a mode of the options type that is not reported
      reportedAs: { ask: "ask" },
      settingsKey: ["mode"],
    },
  },
};
/** The meaning of a shared word is testbud's: another type for it has no reader. */
export const anotherMeaning: HarnessDefinition<{ settings?: string }> = {
  // @ts-expect-error settings is a record wherever it is offered
  options: { settings: true },
};

// --- The kit checks the function ---
assertHarness(adapter, acme);
// @ts-expect-error the function, not the harness it makes
assertHarness(adapter, acme());
