/**
 * What a session calls a declared MCP server, held to the real `claude`
 * (2.1.187 and 2.1.358): which hooks reach it, by the name they are written
 * with. When this fails, `experimental_mcpRunNames` in `./dialect.ts` is stale.
 */
import { join } from "node:path";

import { mapValues } from "remeda";
import { afterAll, describe, expect } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { layDown } from "../../testing/mcp-repositories.test-support.js";
import {
  expectRunNames,
  expectMatchInside,
  generatedCase,
  NAME_INSIDE_ANOTHER,
  mcpProbe,
  type McpProbe,
  toolsOf,
  type RunNamesCase,
} from "../../testing/mcp-run-names.test-support.js";
import { claudeCodeDialect } from "./dialect.js";
import { claudeCodeRuntime } from "./runtime.js";
import { runSession } from "./scripted-session.test-support.js";

const tmp = makeTmpDir("claude-mcp-run-names");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const PLUGIN = "my-plug";
const NAMES = ["good", "my.srv", "my-dash"];
const FULL = (server: string): string => `plugin:${PLUGIN}:${server}`;

/** The user has `fx`, and a plugin called `other` that starts `ox`. */
const ELSEWHERE = { fx: "user", "plugin:other:ox": "other" };
const NOWHERE = { ox: null, ghost: null };
const OPEN = [
  "server fx",
  "server ghost",
  "server ox",
  "server plugin:other:ox",
  "tool-name fx",
  "tool-name ghost",
  "tool-name ox",
  "tool-name plugin_other_ox",
];
const IN_TOOLS = { fx: true, plugin_other_ox: true, ox: false, ghost: false };

const CASES: Readonly<Record<string, RunNamesCase>> = {
  "a project's own server: its declared name": {
    by: "project",
    declared: { project: NAMES },
    servers: {
      ...ELSEWHERE,
      ...NOWHERE,
      good: "project",
      "my.srv": "project",
      "my-dash": "project",
      my_srv: null,
      Good: null,
    },
    inMatcher: { ...IN_TOOLS, good: true, my_srv: true, "my-dash": true },
    undeclared: [...OPEN, "server my_srv", "server Good"],
  },
  "a plugin's own server: its full name alone": {
    by: "plugin",
    declared: { project: [], plugin: { name: PLUGIN, servers: NAMES } },
    servers: {
      ...ELSEWHERE,
      ...NOWHERE,
      good: null,
      "my.srv": null,
      [FULL("good")]: "plugin",
      [FULL("my.srv")]: "plugin",
      [`${PLUGIN}:good`]: null,
      [`plugin_${PLUGIN}_good`]: null,
    },
    inMatcher: {
      ...IN_TOOLS,
      good: false,
      my_srv: false,
      [`plugin_${PLUGIN}_good`]: true,
      [`plugin_${PLUGIN}_my_srv`]: true,
      [`plugin_${PLUGIN}_my-dash`]: true,
    },
    undeclared: [
      ...OPEN,
      `server ${PLUGIN}:good`,
      `server plugin_${PLUGIN}_good`,
    ],
  },
  "a project's hook on a plugin's server: the full name": {
    by: "project",
    declared: { project: [], plugin: { name: PLUGIN, servers: NAMES } },
    servers: { good: null, [FULL("good")]: "plugin" },
    inMatcher: { good: false, [`plugin_${PLUGIN}_good`]: true },
    undeclared: [],
  },
};

const manifest = (called: string) => ({
  ".claude-plugin/plugin.json": JSON.stringify({
    name: called,
    version: "1.0.0",
  }),
});

/** Every hook of the case, on one call each. */
const hooksOf = (
  { servers, inMatcher }: RunNamesCase,
  { onServer, onTools }: McpProbe,
) => ({
  PreToolUse: [
    { matcher: "Bash", hooks: Object.keys(servers).map(onServer) },
    ...Object.keys(inMatcher).map((n) =>
      onTools(toolsOf(claudeCodeDialect, n)),
    ),
  ],
});

/** The repository, the plugin beside it and another plugin, written below `at`. */
function laid(at: string, probe: RunNamesCase, kit: McpProbe) {
  const [repo, plugin, other] = ["repo", "plugin", "other"].map((d) =>
    join(at, d),
  );
  const config = (names: readonly string[], who: string) => ({
    ".mcp.json": JSON.stringify({
      mcpServers: Object.fromEntries(names.map((n) => [n, kit.server(who, n)])),
    }),
  });
  const hooks = hooksOf(probe, kit);
  const settings = { enableAllProjectMcpServers: true };
  layDown(repo, {
    ...config(probe.declared.project, "project"),
    ".claude/settings.json": JSON.stringify(
      probe.by === "project" ? { ...settings, hooks } : settings,
    ),
  });
  layDown(plugin, {
    ...manifest(PLUGIN),
    ...config(probe.declared.plugin?.servers ?? [], "plugin"),
    ...(probe.by === "plugin"
      ? { "hooks/hooks.json": JSON.stringify({ hooks }) }
      : {}),
  });
  layDown(other, { ...manifest("other"), ...config(["ox"], "other") });
  return { repo, plugins: [plugin, other] };
}

/** What ran in one session of the case. */
async function ranIn(
  name: string,
  probe: RunNamesCase,
): Promise<readonly string[]> {
  const at = join(tmp, name.replaceAll(/\W+/g, "-"));
  const kit = mcpProbe(at);
  const { repo, plugins } = laid(at, probe, kit);
  const calls = Object.keys(probe.inMatcher).map((n) => ({
    tool: claudeCodeDialect.mcpTool.name({
      server: n,
      tool: "ping",
      place: "model",
    }),
    input: {},
  }));
  await runSession({
    at,
    cwd: repo,
    plugins,
    userServers: { fx: kit.server("user", "fx") },
    model: [RUN_BASH, ...calls, { text: "ok" }],
  });
  return kit.ran();
}

const RUN_BASH = { tool: "Bash", input: { command: "true" } };

/** What runs of a plugin called `own` that a marketplace lists as `listed`. */
async function ranOfListed(names: readonly string[]) {
  const at = join(tmp, "listed");
  const { server, onServer, ran } = mcpProbe(at);
  const market = join(at, "market");
  layDown(market, {
    ".claude-plugin/marketplace.json": JSON.stringify({
      name: "m",
      owner: { name: "o" },
      plugins: [{ name: "listed", source: "./p", description: "d" }],
    }),
  });
  layDown(join(market, "p"), {
    ...manifest("own"),
    ".mcp.json": JSON.stringify({
      mcpServers: { good: server("plugin", "good") },
    }),
    "hooks/hooks.json": JSON.stringify({
      hooks: { PreToolUse: [{ matcher: "Bash", hooks: names.map(onServer) }] },
    }),
  });
  await runSession({
    at,
    cwd: join(at, "empty"),
    installed: { market, id: "listed@m" },
    model: [RUN_BASH, { text: "ok" }],
  });
  return ran();
}

describe("a hook reaches a server by the name the dialect gives", () => {
  const it = testOnAgent(claudeCodeRuntime);
  // Guards: a hook called dead that runs on a server its pattern finds inside.
  it("a pattern reaches a server whose name holds another's", async () => {
    const ran = await ranIn("inside", NAME_INSIDE_ANOTHER);
    expectMatchInside(ran, claudeCodeDialect);
  }, 60_000);
  // Guards: a kind of name nobody typed into the cases.
  (["project", "plugin"] as const).forEach((by) => {
    it(`a ${by}'s own servers, by generated names`, async () => {
      const probe = await generatedCase(by, claudeCodeDialect);
      const ran = await ranIn(`generated ${by}`, probe);
      expectRunNames(ran, claudeCodeDialect, probe);
    }, 60_000);
  });
  mapValues(CASES, (probe, name) => {
    it(
      name,
      async () => {
        expectRunNames(await ranIn(name, probe), claudeCodeDialect, probe);
      },
      60_000,
    );
  });

  it("an installed plugin's server goes by the manifest's name for it", async () => {
    const names = ["plugin:listed:good", "plugin:own:good"];
    expect(await ranOfListed(names)).toEqual([
      "server plugin:own:good -> plugin",
    ]);
  }, 60_000);

  // Why the verdict asks whose hook it is: this one runs, for whoever opens the
  // repository itself, and not for whoever installs the plugin.
  it("a plugin's hook on a short name reaches the project's server of that name", async () => {
    const probe: RunNamesCase = {
      by: "plugin",
      declared: { project: ["good"] },
      servers: { good: "project", ghost: null },
      inMatcher: { good: true, ghost: false },
      undeclared: ["server ghost", "tool-name ghost"],
    };
    expectRunNames(await ranIn("both", probe), claudeCodeDialect, probe);
  }, 60_000);
});
