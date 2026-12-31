/**
 * A `SessionStart` hook whose matcher names no way a session starts never runs,
 * held to the real program; testbud takes points for one. No model and no key.
 *
 * WHAT IT DOES NOT COVER: a session started with `--init` or `--maintenance`;
 * the live probe of those is in `./dialect.ts`, beside the matchers.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect } from "vitest";

import { runHarnessTest } from "../../entries/index.js";
import { scriptModel } from "../../harness-test.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { harnessOn } from "../../testing/harnesses.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";
import { claudeCodeRuntime } from "./runtime.js";

const it = testOnAgent(claudeCodeRuntime);

it("a session starts none of the hooks that wait for a setup", async () => {
  const on = (matcher: string) => ({
    matcher,
    hooks: [{ type: "command", command: `echo ${matcher} >> started.txt` }],
  });
  const SessionStart = ["startup", "init", "maintenance"].map(on);
  await using session = await runHarnessTest(harnessOn(claudeCodeAdapter), {
    project: {
      files: {
        ".claude/settings.json": JSON.stringify({ hooks: { SessionStart } }),
      },
    },
    model: scriptModel([{ text: "done" }]),
    prompt: "go",
    timeoutMs: 60_000,
    sandbox: { dangerouslyUnsandboxed: "a fixture this test wrote" },
  });
  // Guards: points for a hook that does run. `startup` is the control.
  expect(readFileSync(join(session.cwd, "started.txt"), "utf-8")).toBe(
    "startup\n",
  );
}, 90_000);
