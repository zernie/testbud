/**
 * Which test files may start a real agent (`claude`, `codex`, `copilot`,
 * `cursor-agent`): the ones the file name says it of.
 *
 *     x.test.ts             starts none: in the `unit` project every agent is a
 *                           stub that refuses (`test/no-agents.setup.ts`)
 *     x.real-agent.test.ts  asks the real program (the `real-agent` project)
 *
 * The files of `test/real-agent/grandfathered.json` are older than the rule and
 * mix both kinds. That list only shrinks: TODO(#1737).
 */
import { readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import * as Schema from "effect/Schema";

const ROOT = resolve(import.meta.dirname, "..", "..");

/** How the name of a file that starts a real agent ends. */
export const REAL_AGENT_SUFFIX = ".real-agent.test.ts";

/** Names the folder of refusing agents a unit file has on its PATH. */
export const STUBS_ENV = "TESTBUD_NO_AGENTS";

/** The list of the older files, from the repository root. */
export const GRANDFATHERED = "test/real-agent/grandfathered.json";

/** One older file, and what in it reaches an agent. */
const OlderFiles = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.NonEmptyString),
);
const decode = Schema.decodeUnknownSync(OlderFiles);

/** Each older file, from the repository root, with its reason. */
export const olderFiles = (): Readonly<Record<string, string>> =>
  decode(readFileSync(join(ROOT, GRANDFATHERED), "utf8"));

/** Where a test file stands: it asks agents, it is on the old list, or neither. */
export type AgentAccess = "real-agent" | "grandfathered" | "none";

/** The access of the test file at the absolute path `file`. */
export function agentAccess(
  file: string,
  older: Readonly<Record<string, string>>,
): AgentAccess {
  if (file.endsWith(REAL_AGENT_SUFFIX)) return "real-agent";
  const path = relative(ROOT, file).split(sep).join("/");
  return Object.hasOwn(older, path) ? "grandfathered" : "none";
}
