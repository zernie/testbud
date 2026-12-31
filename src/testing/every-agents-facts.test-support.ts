/**
 * The facts of every registered agent. An adapter in the registry with no row
 * here does not compile.
 */
import type { HarnessName } from "../adapter-registry.js";
/* eslint-disable local/no-harness-names -- a program is asked in its own words, by the probes in its own folder; the table needs a row for a new harness */
import { claudeCodeFacts } from "../adapters/claude-code/facts.test-support.js";
import { codexFacts } from "../adapters/codex/facts.test-support.js";
import type { AgentFacts } from "./agent-facts.test-support.js";

const FACTS = {
  "claude-code": claudeCodeFacts,
  codex: codexFacts,
} as const satisfies Readonly<Record<HarnessName, AgentFacts>>;
/* eslint-enable local/no-harness-names */

/** By the name of its adapter. */
export const EVERY_AGENTS_FACTS: Readonly<Record<string, AgentFacts>> = FACTS;
