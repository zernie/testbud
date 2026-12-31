/**
 * Type-level constraint: `audit` cannot charge for what nobody measured. A
 * verdict that costs points carries the measurement it rests on, and a rule says
 * what every kind of its finding weighs, in the grade and in `lint` at once, so
 * a new kind waits for a decision.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import type { HarnessName } from "../../dist/adapter-registry.js";
import { claudeCodeDialect } from "../../dist/adapters/claude-code/dialect.js";
import { codexDialect } from "../../dist/adapters/codex/dialect.js";
import type { AgentLoad } from "../../dist/core/agent-files.js";
import type { HarnessDialect } from "../../dist/core/dialect.js";
import type { McpServerVerdict } from "../../dist/core/mcp-run-names.js";
import {
  UNSURE,
  type Weight,
  type WeightByKind,
} from "../../dist/core/weight-by-kind.js";
import type { ScanInput } from "../../dist/core/rule.js";

const capturedFrom = "a probe";
export const verdicts: readonly (AgentLoad | McpServerVerdict)[] = [
  { kind: "left-out", lacks: ["description"], capturedFrom },
  { kind: "never-runs", runName: "a:b", capturedFrom },
];

// @ts-expect-error -- charged, and nothing says where it was measured
export const guessedAgent: AgentLoad = { kind: "left-out", lacks: ["name"] };
// @ts-expect-error -- charged, and nothing says where it was measured
export const guessedName: McpServerVerdict = {
  kind: "never-runs",
  runName: "a",
};

type Agent = ScanInput["frontmatterIssues"][number]["load"];
type Server = ScanInput["mcpHookIssues"][number]["kind"];

// @ts-expect-error -- nobody decided what `unknown` weighs
export const agents: WeightByKind<Agent, "frontmatter"> = {
  "left-out": { price: "frontmatter" },
  loads: UNSURE,
};
// @ts-expect-error -- nobody decided what `undeclared-server` weighs
export const servers: WeightByKind<Server, "mcp-hook"> = {
  incomplete: { price: "mcp-hook" },
  "other-name": { price: "mcp-hook" },
};
export const both: Weight<"frontmatter"> = {
  price: "frontmatter",
  // @ts-expect-error -- what costs points keeps the severity of its rule
  ceiling: "warn",
};

/** The facts a charge rests on: stated, if only as `undefined` for one that does not apply. */
interface ChargedFacts {
  readonly experimental_agentFiles:
    | Required<NonNullable<HarnessDialect["experimental_agentFiles"]>>
    | undefined;
  readonly experimental_mcpRunNames: NonNullable<
    HarnessDialect["experimental_mcpRunNames"]
  >;
}
// Every registered harness states them; a new one does not compile without.
export const stated: Readonly<Record<HarnessName, ChargedFacts>> = {
  "claude-code": claudeCodeDialect,
  codex: codexDialect,
};
declare const thirdParty: HarnessDialect;
// @ts-expect-error -- a dialect that says nothing is no registered harness's
export const silent: ChargedFacts = thirdParty;
