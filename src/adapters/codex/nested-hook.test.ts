/**
 * `compile` over a `.codex/config.toml` that already holds hooks in the nested
 * form Codex documents (#1486): the user's entries stay as they are and
 * testbud's line is added beside them, once.
 */
import { afterEach, expect, test } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { runCliInProcess } from "../../host/cli-in-process.io.js";
import { tomlSettingsCodec } from "../../core/settings-codec.js";
import { linkTestbud } from "../../testing/linked-testbud.test-support.js";

const CONFIG = ".codex/config.toml";

const NESTED = `# mine
[[hooks.PreToolUse]]
matcher = "Bash"

[[hooks.PreToolUse.hooks]]
type = "command"
command = "echo hi"

[[hooks.PreToolUse.hooks]]
type = "prompt"
prompt = "is it safe?"
`;

const HOOK = `import { experimental_defineHook, deny, allow } from "testbud/hook";
export default experimental_defineHook({
  on: "PreToolUse",
  decide: (e) =>
    e.command.runs("git push", { force: true }) ? deny("no") : allow(),
});
`;

const OURS: unknown = expect.stringContaining(".testbud/hooks/g.hook.mjs");

const dir = makeTmpDir();
afterEach(() => {
  cleanupTmpDir(dir);
});

const put = (path: string, text: string): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};

test("compile keeps a nested hook of the user and adds its own line once", async () => {
  linkTestbud(dir);
  put(".testbudrc.json", JSON.stringify({ harnesses: { codex: {} } }));
  put(".testbud/hooks/g.hook.mjs", HOOK);
  put(CONFIG, NESTED);
  const first = await runCliInProcess(["compile"], { cwd: dir });
  expect(first.stderr).not.toContain("✗");
  expect(first.exitCode).toBe(0);
  const text = readFileSync(join(dir, CONFIG), "utf-8");
  // Guards: the user's bytes are still there, comment included.
  expect(text).toContain(NESTED.trimEnd());
  expect(tomlSettingsCodec.parse(text)).toMatchObject({
    hooks: {
      PreToolUse: [
        {
          matcher: "Bash",
          hooks: [
            { type: "command", command: "echo hi" },
            { type: "prompt", prompt: "is it safe?" },
          ],
        },
        { command: OURS },
      ],
    },
  });
  await runCliInProcess(["compile"], { cwd: dir });
  // Guards: the line is found again in a list that holds both forms.
  expect(readFileSync(join(dir, CONFIG), "utf-8")).toBe(text);
});
