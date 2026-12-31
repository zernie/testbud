/**
 * What `audit` charges for the MCP server a hook names (#1649), and for what a
 * plugin keeps in its manifest folder (#1604). What the program does with each is
 * measured beside this file, in `mcp-run-names.real-agent.test.ts` and
 * `manifest-folder.real-agent.test.ts`.
 */
import { join } from "node:path";

import { mapValues, pickBy } from "remeda";
import { afterAll, describe, expect, it } from "vitest";

import { tomlSettingsCodec } from "../../core/settings-codec.js";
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
import { codexLayout } from "./layout.js";

const tmp = makeTmpDir("codex-audit-charges");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const repository = (matcher: string, hook: object): ChargeCase["files"] => ({
  "AGENTS.md": "# Rules\n\nBe brief.\n",
  ".codex/config.toml": tomlSettingsCodec.render({
    mcp_servers: {
      good: { command: "node", args: ["server.js"] },
      "my-dash": { command: "node", args: ["dash.js"] },
    },
  }),
  ".codex/hooks.json": JSON.stringify({
    hooks: { PreToolUse: [{ matcher, hooks: [hook] }] },
  }),
});
const calling = (server: string) =>
  repository("Bash", { type: "mcp_tool", server, tool: "ping" });
const onToolsOf = (server: string) =>
  repository(`mcp__${server}__.*`, { type: "command", command: "echo hi" });

const ROWS: Readonly<Record<string, ChargeCase>> = {
  "a hook calls a declared server": { files: calling("good"), charged: false },
  "a matcher names a declared server": {
    files: onToolsOf("good"),
    charged: false,
  },
  "a matcher has a server's name as no tool's name can": {
    files: onToolsOf("my-dash"),
    charged: true,
    says: "mcp__my_dash__",
  },
  "a matcher has that name as a tool's does": {
    files: onToolsOf("my_dash"),
    charged: false,
  },
  "a hook calls a server declared nowhere": {
    files: calling("ghost"),
    charged: false,
    says: "ghost",
  },
  "a matcher names a server declared nowhere": {
    files: onToolsOf("ghost"),
    charged: false,
    says: "ghost",
  },
};

/** The layout reads no plugin, so nothing is said of one's folders. */
const FOLDERS: Readonly<Record<string, ChargeCase>> = {
  "a skill in a plugin's manifest folder": {
    files: {
      ...calling("good"),
      ".codex-plugin/plugin.json": JSON.stringify({
        name: "planted",
        version: "1.0.0",
        description: "d",
      }),
      ".codex-plugin/skills/dig/SKILL.md":
        "---\nname: dig\ndescription: Checks a changelog entry for spelling\n---\nBody\n",
    },
    charged: false,
  },
};

describe.each([
  ["the server a hook names", ROWS],
  ["what is in the manifest folder", FOLDERS],
])("%s", (_, rows) => {
  mapValues(rows, (row, name) => {
    it(name, async () => {
      const at = join(tmp, name.replaceAll(/\W+/g, "-"));
      await expectCharge(row, { at, harness: codexLayout.name });
    });
  });
});

describe("lint, without the preset, with it and with the rules raised", () => {
  const INCOMPLETE: ChargeCase = {
    files: repository("Bash", { type: "mcp_tool", server: "good" }),
    charged: true,
    says: "mcp_tool",
  };
  const { "a hook calls a server declared nowhere": undeclared } = ROWS;
  it.each([
    ["a hook calls a server declared nowhere", undeclared, ALWAYS_WARNS],
    ["a hook names no tool", INCOMPLETE, FAILS_UNDER_PRESET],
  ])("%s", async (name, row, expected) => {
    const at = join(tmp, `exit ${name}`.replaceAll(/\W+/g, "-"));
    const where = { at, harness: codexLayout.name };
    await expectLint(row ?? expect.fail(name), where, expected);
  });
  mapValues(
    pickBy(ROWS, (row) => row.says !== undefined),
    (row, name) => {
      it(`lint agrees: ${name}`, async () => {
        const at = join(tmp, `lint ${name}`.replaceAll(/\W+/g, "-"));
        await expectSameAnswer(row, { at, harness: codexLayout.name });
      });
    },
  );
});
