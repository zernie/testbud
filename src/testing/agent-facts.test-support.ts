/**
 * Every fact a harness states about itself in its dialect, for every agent the
 * tests know: `"stated"`, or the issue that tracks the hole.
 *
 * WHY IT EXISTS. An absent fact is legal: testbud then claims nothing. That made
 * a hole invisible, and an agent added later could take over its neighbour's
 * answer without anyone being asked (Cursor starts an agent file that Claude
 * Code skips). Here a new fact, or a new agent, does not compile until each cell
 * is filled, and a hole does not compile without its issue.
 *
 * TO CLOSE A HOLE: state the fact in the dialect, hold it to the real program,
 * and write `"stated"`. `agent-facts.test.ts` compares each cell with the
 * dialect, both ways, so a closed hole cannot stay on the list.
 */
import type { HarnessDialect } from "../core/dialect.js";
import type { IssueRef } from "../harness-suite.js";
import type { AGENTS } from "./harnesses.test-support.js";

/** A fact the dialect may leave out. */
export type Fact = Extract<keyof HarnessDialect, `experimental_${string}`>;
type AgentName = (typeof AGENTS)[number]["name"];

const STATED = "stated";

/* eslint-disable local/no-harness-names -- the one table with a column per agent */
export const AGENT_FACTS: Readonly<
  Record<Fact, Readonly<Record<AgentName, typeof STATED | IssueRef>>>
> = {
  experimental_agentFiles: {
    "claude-code": STATED,
    codex: "#1718",
    copilot: "#1717",
    cursor: STATED,
  },
  experimental_frontmatterLoad: {
    "claude-code": STATED,
    codex: STATED,
    copilot: "#1717",
    cursor: "#1717",
  },
  experimental_hookMatcherSubjects: {
    "claude-code": STATED,
    codex: STATED,
    copilot: STATED,
    cursor: STATED,
  },
  experimental_mcpRunNames: {
    "claude-code": STATED,
    codex: STATED,
    copilot: "#1717",
    cursor: "#1717",
  },
  experimental_sessionAgent: {
    "claude-code": STATED,
    codex: "#1718",
    copilot: "#1717",
    cursor: "#1717",
  },
  experimental_skillLoad: {
    "claude-code": STATED,
    codex: STATED,
    copilot: STATED,
    cursor: STATED,
  },
};
/* eslint-enable local/no-harness-names */
