/**
 * What each harness is said to do with an agent file that lacks a name or a
 * description, held to the real program.
 *
 * WHY IT EXISTS. Harnesses differ here: one skips a file with no description,
 * another starts it as any other agent. A harness whose answer was copied from
 * its neighbour would have testbud say that a working agent never loads.
 *
 * WHEN IT FAILS, the dialect's `experimental_agentFiles` is wrong or stale: fix
 * that, not the expectation.
 */
import { join } from "node:path";
import { realpathSync } from "node:fs";

import { intersection, keys, mapKeys, mapValues, pickBy } from "remeda";
import { afterAll, expect } from "vitest";

/* eslint-disable local/no-harness-names -- a harness is asked in its own words, by the probe in its own folder; `agentSuite` below fails to compile until a new harness has one */
import { claudeLoads } from "./adapters/claude-code/loaded-session.test-support.js";
import { cursorAgents } from "./testing/cursor-offered-skills.test-support.js";
/* eslint-enable local/no-harness-names */
import type { HarnessAdapter } from "./core/adapter.js";
import { agentFileVerdict, agentLoad } from "./core/agent-files.js";
import { foldersOf } from "./core/layout-lists.js";
import { MARKDOWN } from "./core/markdown-surfaces.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { testWithBinary } from "./testing/binaries.test-support.js";
import { agentSuite, notYet } from "./testing/harnesses.test-support.js";
import type { AgentSession } from "./testing/loaded-session.test-support.js";
import { layDown } from "./testing/mcp-repositories.test-support.js";

// The program reports real paths, and a Mac's temp folder is a link.
const tmp = realpathSync(makeTmpDir("agent-load"));
afterAll(() => {
  cleanupTmpDir(tmp);
});

/** A file of each shape, by the name of the file and of its agent. */
const FILES: Readonly<Record<string, string>> = mapValues(
  {
    whole: ["name: whole", "description: d"],
    "no-description": ["name: no-description"],
    "null-description": ["name: null-description", "description:"],
    "no-name": ["description: d"],
    neither: ["color: red"],
  },
  (header) => ["---", ...header, "---", "Body", ""].join("\n"),
);

/** The files testbud says a project's session has as agents. */
const saidLoaded = ({ dialect }: HarnessAdapter): readonly string[] =>
  keys(
    pickBy(
      FILES,
      (text) =>
        agentFileVerdict(text, "project", dialect).kind === "agent" &&
        agentLoad(MARKDOWN.agent(text, dialect), "project", dialect).kind ===
          "loads",
    ),
  );

type AgentList = (session: AgentSession) => Promise<readonly string[]>;

const agrees =
  (binary: string, agentsOf: AgentList) =>
  (adapter: HarnessAdapter): void => {
    testWithBinary(binary)(
      "is an agent exactly where testbud says so",
      async () => {
        const folder = foldersOf(adapter.layout, "agent", "project")[0]?.dir;
        const cwd = join(tmp, adapter.name, "repo");
        layDown(
          cwd,
          mapKeys(FILES, (name) => `${folder ?? ""}/${name}.md`),
        );
        const agents = await agentsOf({
          cwd,
          home: join(tmp, adapter.name, "home"),
        });
        // THE CONTROL: a program that loaded nothing would agree with any claim.
        expect(agents).toContain("whole");
        // Guards: "it won't register" said of an agent that works, or not said of one that is gone.
        expect(intersection(keys(FILES), agents)).toEqual(saidLoaded(adapter));
      },
      60_000,
    );
  };

const claudeAgents: AgentList = async (session) => {
  const { agent } = claudeLoads.ask(session);
  if (agent.kind === "does-not-say") throw new Error(agent.why);
  return Promise.resolve(agent.names);
};

/* eslint-disable local/no-harness-names -- the probes imported above */
agentSuite("an agent file that lacks a field", {
  "claude-code": agrees("claude", claudeAgents),
  codex: notYet("#1718"),
  copilot: notYet("#1717"),
  cursor: agrees("cursor-agent", cursorAgents),
});
/* eslint-enable local/no-harness-names */
