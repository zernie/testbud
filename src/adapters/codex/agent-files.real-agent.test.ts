/**
 * Which subagent files a session has, held to the real `codex` (0.153.0 and
 * 0.180.0): a project's `.codex/agents/**.toml` that sets a name, a description
 * and its instructions, and no file of a plugin. testbud's Codex layout reads no
 * subagents yet, so nothing is charged for one; this is what a rule on them
 * would have to say (#1650).
 */
import { join } from "node:path";

import { mapKeys, mapValues } from "remeda";
import { afterAll, describe, expect } from "vitest";

import { tomlSettingsCodec } from "../../core/settings-codec.js";
import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { layDown } from "../../testing/mcp-repositories.test-support.js";
import { codexRuntime } from "./runtime.js";
import { runSession } from "./scripted-session.test-support.js";

const tmp = makeTmpDir("codex-agent-files");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const FULL = { description: "d", developer_instructions: "Do" };

/** The agent files, by path; each names its agent after itself, bar one. */
const FILES = {
  "full-one.toml": { name: "full-one", ...FULL },
  "sub/nested-one.toml": { name: "nested-one", ...FULL },
  "blank-described.toml": {
    name: "blank-described",
    description: "  ",
    developer_instructions: "Do",
  },
  "undescribed.toml": { name: "undescribed", developer_instructions: "Do" },
  "uninstructed.toml": { name: "uninstructed", description: "d" },
  "unnamed.toml": FULL,
  "other-suffix.txt": { name: "other-suffix", ...FULL },
};

const files = (folder: string): Readonly<Record<string, string>> => ({
  ...mapKeys(
    mapValues(FILES, (fields) => tomlSettingsCodec.render(fields)),
    (path) => `${folder}/${path}`,
  ),
  [`${folder}/in-markdown.md`]:
    "---\nname: in-markdown\ndescription: d\n---\nDo\n",
});

const NAMES = [
  "full-one",
  "nested-one",
  "blank-described",
  "undescribed",
  "uninstructed",
  "unnamed",
  "other-suffix",
  "in-markdown",
];

/** Our agents among the roles the model is told it may start. */
const offered = (requests: readonly string[]): readonly string[] =>
  NAMES.filter((name) =>
    requests.some((r) => r.includes(String.raw`\n${name}: {\n`)),
  );

describe("the subagent files a session has", () => {
  const it = testOnAgent(codexRuntime);

  it("a project's: each that sets all three fields", async () => {
    const at = join(tmp, "project");
    const cwd = join(at, "repo");
    layDown(cwd, files(".codex/agents"));
    const { requests, printed } = await runSession({ at, cwd });
    expect(offered(requests)).toEqual(["full-one", "nested-one"]);
    expect(printed).toMatch(/`undescribed` must define a description/);
    expect(printed).toMatch(/unnamed\.toml must define a non-empty `name`/);
  }, 60_000);

  it("a plugin's: none", async () => {
    const at = join(tmp, "plugin");
    const { requests } = await runSession({
      at,
      cwd: join(at, "repo"),
      plugin: {
        name: "planted",
        files: {
          ".codex-plugin/plugin.json": JSON.stringify({
            name: "planted",
            version: "1.0.0",
            description: "d",
          }),
          "skills/dig/SKILL.md":
            "---\nname: dig\ndescription: Use for digging\n---\nBody\n",
          ...files("agents"),
        },
      },
    });
    const sent = requests.join("\n");
    // Guards: a plugin that did not load, or a session with no agents at all.
    expect(sent).toContain("planted:dig:");
    expect(sent).toContain('"name":"spawn_agent"');
    expect(offered(requests)).toEqual([]);
  }, 60_000);
});
