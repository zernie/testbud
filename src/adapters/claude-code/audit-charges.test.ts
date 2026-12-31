/**
 * What `audit` charges and what the program does, row by row, for the MCP
 * servers of hooks (#1648, #1649), the fields of a subagent (#1650) and the
 * manifest folder (#1604). What the program does is measured beside this file:
 * `mcp-run-names`, `agent-fields` and `manifest-folder`, each `.real-agent.test.ts`.
 */
import { join } from "node:path";

import { mapKeys, mapValues, pickBy } from "remeda";
import { afterAll, describe, expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import {
  expectCharge,
  type ChargeCase,
} from "../../testing/audit-charges.test-support.js";
import {
  ALWAYS_WARNS,
  expectLint,
  expectSameAnswer,
  FAILS_UNDER_PRESET,
} from "../../testing/lint-ceiling.test-support.js";
import { claudeCodeLayout } from "./layout.js";

const tmp = makeTmpDir("claude-audit-charges");
afterAll(() => {
  cleanupTmpDir(tmp);
});

type Files = ChargeCase["files"];

const header = (...lines: readonly string[]): string =>
  ["---", ...lines, "---", "Do it.", ""].join("\n");
const skill = (name: string): string =>
  header(`name: ${name}`, "description: Checks a changelog entry for spelling");
const agent = (name: string): string =>
  header(`name: ${name}`, "description: Reviews a diff", "tools: Read");

const manifest = (more: object = {}): Files => ({
  ".claude-plugin/plugin.json": JSON.stringify({
    name: "planted",
    version: "1.0.0",
    description: "d",
    ...more,
  }),
});
const PLUGIN: Files = {
  ...manifest(),
  "skills/healthy/SKILL.md": skill("healthy"),
};
const PROJECT: Files = {
  "CLAUDE.md": "# Rules\n\nBe brief.\n",
  ".claude/skills/healthy/SKILL.md": skill("healthy"),
};

const servers = (...names: readonly string[]): Files => ({
  ".mcp.json": JSON.stringify({
    mcpServers: Object.fromEntries(
      names.map((name) => [name, { command: "node", args: ["server.js"] }]),
    ),
  }),
});
const hooks = (matcher: string, hook: object): string =>
  JSON.stringify({ hooks: { PreToolUse: [{ matcher, hooks: [hook] }] } });
/** A hook that calls a tool of `server`. */
const calling = (server: string): string =>
  hooks("Bash", { type: "mcp_tool", server, tool: "ping" });
/** A hook on the tools of `server`, as a tool's name spells it. */
const onToolsOf = (server: string): string =>
  hooks(`mcp__${server}__.*`, { type: "command", command: "echo hi" });
const inPlugin = (hooksJson: string): Files => ({
  ...PLUGIN,
  ...servers("good"),
  "hooks/hooks.json": hooksJson,
});
/** That plugin in a folder of a project which declares a `good` of its own. */
const aroundPlugin = (hooksJson: string): Files => ({
  ...PROJECT,
  ...servers("good"),
  ...mapKeys(inPlugin(hooksJson), (path) => `plugins/planted/${path}`),
});
const inProject = (settings: string): Files => ({
  ...PROJECT,
  ...servers("good"),
  ".claude/settings.json": settings,
});

const SERVERS: Readonly<Record<string, ChargeCase>> = {
  "a plugin's hook calls its server by the name the session has": {
    files: inPlugin(calling("plugin:planted:good")),
    charged: false,
  },
  "a plugin's hook calls its server by the declared name": {
    files: inPlugin(calling("good")),
    charged: true,
    says: "plugin:planted:good",
  },
  "a plugin's matcher has its server's name in a tool's": {
    files: inPlugin(onToolsOf("plugin_planted_good")),
    charged: false,
  },
  "a plugin's matcher has its server's declared name": {
    files: inPlugin(onToolsOf("good")),
    charged: true,
    says: "mcp__plugin_planted_good__",
  },
  // The project the plugin is kept in declares a server of that name too.
  "a plugin's hook calls a server of the project around it": {
    files: aroundPlugin(calling("good")),
    folder: "plugins/planted",
    charged: false,
  },
  "a plugin's matcher has the name of a server of the project around it": {
    files: aroundPlugin(onToolsOf("good")),
    folder: "plugins/planted",
    charged: false,
  },
  "a project's hook calls its server by the declared name": {
    files: inProject(calling("good")),
    charged: false,
  },
  "a project's matcher has its server's declared name": {
    files: inProject(onToolsOf("good")),
    charged: false,
  },
  "a project's hook calls a server declared nowhere": {
    files: inProject(calling("ghost")),
    charged: false,
    says: "ghost",
  },
  "a project's matcher names a server declared nowhere": {
    files: inProject(onToolsOf("ghost")),
    charged: false,
    says: "ghost",
  },
  "a plugin's hook calls a server declared nowhere": {
    files: inPlugin(calling("ghost")),
    charged: false,
    says: "ghost",
  },
  "a plugin's matcher names a server declared nowhere": {
    files: inPlugin(onToolsOf("ghost")),
    charged: false,
    says: "ghost",
  },
};

const AGENTS: Readonly<Record<string, ChargeCase>> = {
  "a plugin's subagent with no description": {
    files: {
      ...PLUGIN,
      "agents/quiet.md": header("name: quiet", "tools: Read"),
    },
    charged: false,
    says: "agents/quiet.md",
  },
  "a README among a plugin's subagents": {
    files: { ...PLUGIN, "agents/README.md": "# Our agents\n" },
    charged: false,
    says: "agents/README.md",
  },
  "a project's subagent with no description": {
    files: {
      ...PROJECT,
      ".claude/agents/quiet.md": header("name: quiet", "tools: Read"),
    },
    charged: true,
    says: "agents/quiet.md",
  },
  "a project's subagent with a description of spaces": {
    files: {
      ...PROJECT,
      ".claude/agents/quiet.md": header(
        "name: quiet",
        'description: "  "',
        "tools: Read",
      ),
    },
    charged: false,
  },
  "a README among a project's subagents": {
    files: { ...PROJECT, ".claude/agents/README.md": "# Our agents\n" },
    charged: false,
  },
};

const DIR = ".claude-plugin";
const INSIDE: Files = {
  [`${DIR}/skills/dig/SKILL.md`]: skill("dig"),
  [`${DIR}/agents/digger.md`]: agent("digger"),
  [`${DIR}/commands/look.md`]: header("description: Looks around"),
};
const listing = (entry: object): Files => ({
  [`${DIR}/marketplace.json`]: JSON.stringify({
    name: "m",
    owner: { name: "o" },
    plugins: [{ name: "planted", description: "d", ...entry }],
  }),
});

const FOLDERS: Readonly<Record<string, ChargeCase>> = {
  "nothing names what is in the manifest folder": {
    files: { ...PLUGIN, ...INSIDE },
    charged: true,
    says: `${DIR}/`,
  },
  "a marketplace names the manifest folder as a plugin": {
    files: {
      ...PROJECT,
      ...PLUGIN,
      ...INSIDE,
      ...listing({ source: `./${DIR}` }),
    },
    charged: false,
  },
  "the manifest names the folders in there": {
    files: {
      ...PLUGIN,
      ...INSIDE,
      ...manifest({
        skills: `./${DIR}/skills/`,
        commands: `./${DIR}/commands/`,
        agents: [`./${DIR}/agents/digger.md`],
      }),
    },
    charged: false,
  },
  "a marketplace entry names the files in there": {
    files: {
      ...PLUGIN,
      ...INSIDE,
      ...listing({
        source: "./",
        skills: [`./${DIR}/skills/dig`],
        commands: [`./${DIR}/commands/`],
        agents: [`./${DIR}/agents/digger.md`],
      }),
    },
    charged: false,
  },
  // Guards: a listed folder taken for all that lies under it, though each key
  // loads one kind, from one depth (`manifest-folder.real-agent.test.ts`).
  "a marketplace entry lists the whole folder as skills, which loads none of it":
    {
      files: {
        ...PLUGIN,
        ...INSIDE,
        ...listing({ source: "./", skills: [`./${DIR}`] }),
      },
      charged: true,
      says: `${DIR}/`,
    },
  "a marketplace entry lists the whole folder as commands, which loads it all":
    {
      files: {
        ...PLUGIN,
        ...INSIDE,
        ...listing({ source: "./", commands: [`./${DIR}`] }),
      },
      charged: false,
    },
  "a hook at the root runs a script in there": {
    files: {
      ...PLUGIN,
      "hooks/hooks.json": hooks("Bash", {
        type: "command",
        command: `sh "\${CLAUDE_PLUGIN_ROOT}/${DIR}/hooks/run.sh"`,
      }),
      [`${DIR}/hooks/run.sh`]: "echo hi\n",
    },
    charged: false,
  },
  "a folder in there holds only notes": {
    files: { ...PLUGIN, [`${DIR}/commands/README.txt`]: "Notes\n" },
    charged: false,
  },
};

describe.each([
  ["the server a hook names", SERVERS],
  ["the fields of a subagent", AGENTS],
  ["the manifest folder", FOLDERS],
])("%s", (group, rows) => {
  mapValues(rows, (row, name) => {
    it(name, async () => {
      const at = join(tmp, `${group} ${name}`.replaceAll(/\W+/g, "-"));
      await expectCharge(row, { at, harness: claudeCodeLayout.name });
    });
  });
  mapValues(
    pickBy(rows, (row) => row.says !== undefined),
    (row, name) => {
      it(`lint agrees: ${name}`, async () => {
        const at = join(tmp, `lint ${group} ${name}`.replaceAll(/\W+/g, "-"));
        await expectSameAnswer(row, { at, harness: claudeCodeLayout.name });
      });
    },
  );
});

describe("lint, without the preset, with it and with the rules raised", () => {
  it.each([
    [SERVERS, "a plugin's hook calls a server declared nowhere", ALWAYS_WARNS],
    [AGENTS, "a plugin's subagent with no description", ALWAYS_WARNS],
    [
      SERVERS,
      "a plugin's hook calls its server by the declared name",
      FAILS_UNDER_PRESET,
    ],
    [AGENTS, "a project's subagent with no description", FAILS_UNDER_PRESET],
  ])("%#: $1", async (rows, name, expected) => {
    const row = rows[name] ?? expect.fail(name);
    const at = join(tmp, `exit ${name}`.replaceAll(/\W+/g, "-"));
    await expectLint(row, { at, harness: claudeCodeLayout.name }, expected);
  });
});
