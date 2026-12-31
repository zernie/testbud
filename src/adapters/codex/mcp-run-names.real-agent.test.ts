/**
 * What a session calls a declared MCP server, held to the real `codex`
 * (0.153.0 and 0.180.0): which hooks reach it, by the name they are written
 * with. When this fails, `experimental_mcpRunNames` in `./dialect.ts` is stale.
 */
import { join } from "node:path";

import { mapValues } from "remeda";
import { afterAll, describe } from "vitest";

import { tomlSettingsCodec } from "../../core/settings-codec.js";
import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { layDown } from "../../testing/mcp-repositories.test-support.js";
import {
  expectRunNames,
  expectMatchInside,
  generatedCase,
  NAME_INSIDE_ANOTHER,
  mcpProbe,
  toolsOf,
  type RunNamesCase,
} from "../../testing/mcp-run-names.test-support.js";
import { codexDialect } from "./dialect.js";
import { codexRuntime } from "./runtime.js";
import { runSession } from "./scripted-session.test-support.js";

const tmp = makeTmpDir("codex-mcp-run-names");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const PLUGIN = "my-plug";
const NAMES = ["good", "my-dash"];

/** The same names in both sessions: a plugin's server keeps its own. */
const reaching = (who: string) => ({
  servers: {
    good: who,
    "my-dash": who,
    my_dash: null,
    fx: "user",
    ghost: null,
    [`plugin:${PLUGIN}:good`]: null,
  },
  inMatcher: {
    good: true,
    my_dash: true,
    // Guards: a matcher written with the declared name, which no tool's name has.
    "my-dash": false,
    fx: true,
    ghost: false,
    [`plugin_${PLUGIN}_good`]: false,
  },
  undeclared: [
    "server my_dash",
    "server fx",
    "server ghost",
    `server plugin:${PLUGIN}:good`,
    "tool-name fx",
    "tool-name ghost",
    `tool-name plugin_${PLUGIN}_good`,
  ],
});

const CASES: Readonly<Record<string, RunNamesCase>> = {
  "a project's own server: its declared name": {
    by: "project",
    declared: { project: NAMES },
    ...reaching("project"),
  },
  "a plugin's own server: its declared name too": {
    by: "plugin",
    declared: { project: [], plugin: { name: PLUGIN, servers: NAMES } },
    ...reaching("plugin"),
  },
  "a project's hook on a plugin's server: the same name": {
    by: "project",
    declared: { project: [], plugin: { name: PLUGIN, servers: NAMES } },
    ...reaching("plugin"),
  },
};

async function ranIn(
  name: string,
  { by, declared, servers, inMatcher }: RunNamesCase,
): Promise<readonly string[]> {
  const at = join(tmp, name.replaceAll(/\W+/g, "-"));
  const { server, onServer, onTools, ran } = mcpProbe(at);
  const cwd = join(at, "repo");
  const started = (names: readonly string[], who: string) =>
    Object.fromEntries(names.map((n) => [n, server(who, n)]));
  const hooks = JSON.stringify({
    hooks: {
      PreToolUse: [
        // An `mcp_tool` hook runs before every call to the user's `fx`.
        {
          matcher: "mcp__fx__ping",
          hooks: Object.keys(servers).map(onServer),
        },
        ...Object.keys(inMatcher).map((n) => onTools(toolsOf(codexDialect, n))),
      ],
    },
  });
  layDown(cwd, {
    ".codex/config.toml": tomlSettingsCodec.render({
      mcp_servers: started(declared.project, "project"),
    }),
    ...(by === "project" ? { ".codex/hooks.json": hooks } : {}),
  });
  await runSession({
    at,
    cwd,
    userConfig: { mcp_servers: started(["fx"], "user") },
    plugin: {
      name: PLUGIN,
      files: {
        ".codex-plugin/plugin.json": JSON.stringify({
          name: PLUGIN,
          version: "1.0.0",
          description: "A plugin.",
        }),
        ".mcp.json": JSON.stringify({
          mcpServers: started(declared.plugin?.servers ?? [], "plugin"),
        }),
        ...(by === "plugin" ? { "hooks/hooks.json": hooks } : {}),
      },
    },
    calls: ["fx", ...declared.project, ...(declared.plugin?.servers ?? [])].map(
      (n) => `mcp__${codexDialect.experimental_mcpRunNames?.inToolName(n)}`,
    ),
  });
  return ran();
}

// Codex starts no server with a space in its name (#1678).
const starts = (name: string): boolean => !name.includes(" ");

describe("a hook reaches a server by the name the dialect gives", () => {
  const it = testOnAgent(codexRuntime);
  // Guards: a hook called dead that runs on a server its pattern finds inside.
  it("a pattern reaches a server whose name holds another's", async () => {
    const ran = await ranIn("inside", NAME_INSIDE_ANOTHER);
    expectMatchInside(ran, codexDialect);
  }, 60_000);
  // Guards: a kind of name nobody typed into the cases.
  (["project", "plugin"] as const).forEach((by) => {
    it(`a ${by}'s own servers, by generated names`, async () => {
      const probe = await generatedCase(by, codexDialect, starts);
      const ran = await ranIn(`generated ${by}`, probe);
      expectRunNames(ran, codexDialect, probe);
    }, 60_000);
  });
  mapValues(CASES, (probe, name) => {
    it(
      name,
      async () => {
        expectRunNames(await ranIn(name, probe), codexDialect, probe);
      },
      60_000,
    );
  });
});
