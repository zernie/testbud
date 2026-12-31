/**
 * An agent the project's settings start the session as keeps the tools a
 * subagent loses, held to the real `claude`. When this fails,
 * `experimental_sessionAgent` in `./dialect.ts` is stale.
 */
import { join } from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { afterAll, describe, expect } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { layDown } from "../../testing/mcp-repositories.test-support.js";
import { claudeCodeDialect } from "./dialect.js";
import { claudeCodeRuntime } from "./runtime.js";
import { runSession } from "./scripted-session.test-support.js";

const tmp = makeTmpDir("claude-session-agent");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const AGENT = "lead";
/** Withheld from a subagent whatever its list says. */
const WITHHELD = "Workflow";

const Init = Schema.Struct({
  subtype: Schema.Literal("init"),
  tools: Schema.Array(Schema.String),
});
const decodeInit = Schema.decodeUnknownOption(Schema.fromJsonString(Init));

/** The tools a session in a repository with these settings starts with. */
async function toolsUnder(name: string, settings: object) {
  const at = join(tmp, name);
  const cwd = join(at, "repo");
  layDown(cwd, {
    ".claude/settings.json": JSON.stringify(settings),
    [`.claude/agents/${AGENT}.md`]: [
      "---",
      `name: ${AGENT}`,
      "description: Leads",
      `tools: Read, ${WITHHELD}`,
      "---",
      "Lead.",
      "",
    ].join("\n"),
  });
  const { stdout } = await runSession({ at, cwd, model: [{ text: "ok" }] });
  return stdout
    .split("\n")
    .map((line) => decodeInit(line))
    .flatMap(Option.toArray)
    .flatMap((line) => line.tools);
}

describe("an agent the session starts as", () => {
  testOnAgent(claudeCodeRuntime)(
    "keeps a tool that is withheld from a subagent",
    async () => {
      const settings = { agent: AGENT };
      const tools = await toolsUnder("named", settings);
      // Guards: the setting no longer starting the agent, whose list this is.
      expect(new Set(tools)).toEqual(new Set(["Read", WITHHELD]));
      expect(claudeCodeDialect.neverAvailableTools).toContain(WITHHELD);
      expect(claudeCodeDialect.experimental_sessionAgent?.(settings)).toBe(
        AGENT,
      );
    },
  );
});
