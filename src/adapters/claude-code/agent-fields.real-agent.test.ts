/**
 * Which fields a subagent file needs, held to the real `claude` (2.1.187 and
 * 2.1.358). A project's file wants a name and a description; a plugin's loads
 * whatever it holds, under its file name when it has no other (#1650). When this
 * fails, `experimental_agentFiles` in `./dialect.ts` is stale.
 */
import { join } from "node:path";

import { entries, mapKeys, mapValues, times } from "remeda";
import { afterAll, describe, expect } from "vitest";

import { agentFileVerdict, agentLoad } from "../../core/agent-files.js";
import type { AgentFileScope } from "../../core/agent-file-rules.js";
import { MARKDOWN } from "../../core/markdown-surfaces.js";
import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { layDown } from "../../testing/mcp-repositories.test-support.js";
import { claudeCodeDialect } from "./dialect.js";
import { claudeCodeRuntime } from "./runtime.js";
import { runSession } from "./scripted-session.test-support.js";

const tmp = makeTmpDir("claude-agent-fields");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const SCOPES = ["project", "plugin"] as const;
const FOLDER = { project: ".claude/agents", plugin: "agents" } as const;
const PLUGIN = "planted";

interface AgentFile {
  readonly text: string;
  /** The name a session has it under; `null` when it has none. */
  readonly project: string | null;
  readonly plugin: string;
}

const file = (
  header: readonly string[],
  names: Pick<AgentFile, "project" | "plugin">,
): AgentFile => ({
  text: ["---", ...header, "---", "Body", ""].join("\n"),
  ...names,
});
/** Loads as an agent of a plugin alone. */
const pluginOnly = (plugin: string) => ({ project: null, plugin });

/** A file of each shape, by its path in the agents folder. */
const FILES: Readonly<Record<string, AgentFile>> = {
  full: file(["name: full-one", "description: d"], {
    project: "full-one",
    plugin: "full-one",
  }),
  "no-description": file(["name: undescribed"], pluginOnly("undescribed")),
  "null-description": file(
    ["name: null-described", "description:"],
    pluginOnly("null-described"),
  ),
  "empty-description": file(
    ["name: empty-described", 'description: ""'],
    pluginOnly("empty-described"),
  ),
  // Not empty to Claude Code, so a project's file has a description too (#1650).
  "blank-description": file(["name: blank-described", 'description: "  "'], {
    project: "blank-described",
    plugin: "blank-described",
  }),
  "no-name": file(["description: d"], pluginOnly("no-name")),
  neither: file(["color: red"], pluginOnly("neither")),
  README: { text: "# About these agents\n", ...pluginOnly("README") },
  "sub/named": file(["name: nested-one", "description: d"], {
    project: "nested-one",
    plugin: "sub:nested-one",
  }),
  "sub/unnamed": file(["description: d"], pluginOnly("sub:unnamed")),
};

/** What a session has of a repository with `files`, and one agent it is asked to run. */
function sessionIn(at: string, scope: AgentFileScope, run: string) {
  const repo = join(at, "repo");
  const written = mapKeys(FILES, (name) => `${FOLDER[scope]}/${name}.md`);
  layDown(
    repo,
    Object.fromEntries(entries(written).map(([path, f]) => [path, f.text])),
  );
  if (scope === "plugin")
    layDown(repo, {
      ".claude-plugin/plugin.json": JSON.stringify({
        name: PLUGIN,
        version: "1.0.0",
      }),
    });
  return runSession({
    at,
    cwd: scope === "project" ? repo : join(at, "empty"),
    plugins: scope === "project" ? [] : [repo],
    model: [
      {
        tool: "Agent",
        input: { description: "d", prompt: "go", subagent_type: run },
      },
      // The agent's own turn, the answer, and one more for the note that a
      // subagent left running has finished.
      ...times(4, () => ({ text: "ok" })),
    ],
  });
}

/** Whether testbud says that a session has the file as an agent. */
const isReadAsAgent = (text: string, scope: AgentFileScope): boolean =>
  agentFileVerdict(text, scope, claudeCodeDialect).kind === "agent" &&
  agentLoad(MARKDOWN.agent(text, claudeCodeDialect), scope, claudeCodeDialect)
    .kind === "loads";

const NOT_AN_AGENT = /Agent type '[^']+' not found/;

describe("the subagent files a session has", () => {
  const it = testOnAgent(claudeCodeRuntime);

  SCOPES.forEach((scope) => {
    it(`a ${scope}'s`, async () => {
      const at = join(tmp, scope);
      const { agents } = await sessionIn(at, scope, "general-purpose");
      const own = scope === "plugin" ? `${PLUGIN}:` : "";
      const isThere = (file: AgentFile) =>
        agents.includes(own + (file[scope] ?? file.plugin));
      const there = mapValues(FILES, isThere);
      expect(there).toEqual(mapValues(FILES, (f) => f[scope] !== null));
      // Guards: a file charged as one that will not register, though it does.
      expect(mapValues(FILES, (f) => isReadAsAgent(f.text, scope))).toEqual(
        there,
      );
    }, 60_000);
  });

  it("one with no description runs in a plugin and not in a project", async () => {
    const project = await sessionIn(join(tmp, "a"), "project", "undescribed");
    const plugin = await sessionIn(
      join(tmp, "b"),
      "plugin",
      `${PLUGIN}:undescribed`,
    );
    expect(project.stdout).toMatch(NOT_AN_AGENT);
    expect(plugin.stdout).not.toMatch(NOT_AN_AGENT);
  }, 60_000);
});
