/**
 * What loads out of a plugin's `.codex-plugin/`, held to the real `codex`
 * (0.153.0 and 0.180.0). As in Claude Code, a skill in there loads for nobody
 * until the manifest names its folder or a marketplace names `.codex-plugin/`
 * as the plugin, so neither is a folder to report (#1604). A manifest that names
 * a skills folder replaces the plugin's own `skills/`.
 */
import { join } from "node:path";

import { mapValues } from "remeda";
import { afterAll, describe, expect } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { codexRuntime } from "./runtime.js";
import { runSession } from "./scripted-session.test-support.js";

const tmp = makeTmpDir("codex-manifest-folder");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const INSIDE = "in-manifest-folder";
const ROOT = "in-plugin-root";

const skill = (name: string) =>
  `---\nname: ${name}\ndescription: Use for ${name}\n---\nBody\n`;

const CASES = {
  "nothing names it": { names: {}, inside: false, root: true },
  "the manifest names the folder": {
    names: { skills: "./.codex-plugin/skills/" },
    inside: true,
    root: false,
  },
  "the manifest names it in a list": {
    names: { skills: ["./.codex-plugin/skills"] },
    inside: true,
    root: false,
  },
  "a marketplace names the folder as a plugin": {
    names: {},
    source: "./plugins/p/.codex-plugin",
    inside: true,
    root: false,
  },
};

describe("the manifest folder", () => {
  const it = testOnAgent(codexRuntime);
  mapValues(CASES, ({ names, inside, root, ...from }, name) => {
    it(
      name,
      async () => {
        const at = join(tmp, name.replaceAll(/\W+/g, "-"));
        const files = {
          ".codex-plugin/plugin.json": JSON.stringify({
            name: "planted",
            version: "1.0.0",
            description: "d",
            ...names,
          }),
          [`.codex-plugin/skills/${INSIDE}/SKILL.md`]: skill(INSIDE),
          [`skills/${ROOT}/SKILL.md`]: skill(ROOT),
        };
        const { requests } = await runSession({
          at,
          cwd: join(at, "repo"),
          plugin: { name: "planted", files },
          ...from,
        });
        const sent = requests.join("\n");
        // A crowded list keeps a skill's name and drops its description.
        expect({
          inside: sent.includes(`planted:${INSIDE}:`),
          root: sent.includes(`planted:${ROOT}:`),
        }).toEqual({ inside, root });
      },
      60_000,
    );
  });
});
