/**
 * What the model reads of a tool call `interceptTools` denies, on the real
 * binary and a scripted model: the author's reason, and nothing of testbud's hook.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

import {
  parseClaudeRun,
  claudeCodeLiveDriver,
} from "../../eval-claude-driver.js";
import {
  interceptListText,
  testbudCliOn,
  withDenyHook,
} from "../../eval-kit-intercept.js";
import { evalKitMachine } from "../../host/eval-kit-machine.io.js";
import { startMock } from "../../mock-model.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { claudeCodeHookProtocol } from "./hook-protocol.js";
import { runAgainst } from "./run-against.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";

const REASON = "pushing is off today";
const REQUEST = {
  interceptTools: [
    { tool: "Bash", when: { command: /touch/ }, denyReason: REASON },
  ],
};

const gate = testWithBinary(claudeCodeRuntime.agentBinary);

gate(
  "a denied call never runs, and the model reads the reason without the hook's command",
  async () => {
    const mock = await startMock([
      { tool: "Bash", input: { command: "touch ran.txt" } },
      { text: "done" },
    ]);
    const cwd = mkdtempSync(join(tmpdir(), "intercept-"));
    try {
      const listFile = join(cwd, "list.json");
      const settingsFile = join(cwd, "settings.json");
      const cli = testbudCliOn(evalKitMachine);
      const settings = withDenyHook(
        REQUEST,
        {
          harness: claudeCodeRuntime.name,
          defaults: claudeCodeLiveDriver.runDefaults ?? {},
          hooks: claudeCodeHookProtocol,
          launcher: { node: process.execPath, cli },
        },
        listFile,
      );
      writeFileSync(listFile, interceptListText(REQUEST));
      writeFileSync(settingsFile, JSON.stringify(settings));
      const out = await runAgainst(mock.url, {
        task: "push",
        cwd,
        model: "claude-sonnet-5-5",
        allowedTools: ["Bash"],
        settingsFile,
        timeoutMs: 120_000,
      });
      // Guards (P0): the shipped binary honours the hook's answer.
      expect(existsSync(join(cwd, "ran.txt"))).toBe(false);
      const [call] = parseClaudeRun(out).toolCalls;
      // Guards: the deny is read as a refusal, never as a command that broke.
      expect(call?.outcome.state).toBe("denied");
      // Guards (P1): the model reads the reason, after the harness's own words
      // for a refusal, and no `[command]` of the hook that gave it.
      expect(call?.resultText.endsWith(REASON)).toBe(true);
      expect(call?.resultText).not.toContain("[");
    } finally {
      mock.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  },
);
