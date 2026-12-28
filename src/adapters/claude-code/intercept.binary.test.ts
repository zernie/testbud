/**
 * A tool call `interceptTools` denies, on the real binary and a scripted model:
 * the model reads the author's reason and nothing of testbud's hook, and the
 * project's own settings cannot turn the deny off.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { omit } from "remeda";
import { afterEach, expect, vi } from "vitest";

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

afterEach(() => {
  vi.unstubAllEnvs();
});

/** The run's settings: the deny hook, and what it needs to hold. */
const denying = (listFile: string) =>
  withDenyHook(
    REQUEST,
    {
      harness: claudeCodeRuntime.name,
      defaults: claudeCodeLiveDriver.runDefaults ?? {},
      hooks: claudeCodeHookProtocol,
      launcher: {
        node: process.execPath,
        cli: testbudCliOn(evalKitMachine),
      },
    },
    listFile,
  );

type Settings = ReturnType<typeof denying>;

/** Write the run's list and settings files into `cwd`; the settings file. */
function laid(cwd: string, adjust: (s: Settings) => object): string {
  const listFile = join(cwd, "list.json");
  const settingsFile = join(cwd, "settings.json");
  writeFileSync(listFile, interceptListText(REQUEST));
  writeFileSync(settingsFile, JSON.stringify(adjust(denying(listFile))));
  return settingsFile;
}

/** One run whose agent calls the denied command, in a project with `local` as its own settings. */
async function pushIn(
  local: object,
  adjust: (s: Settings) => object = (s) => s,
) {
  const mock = await startMock([
    { tool: "Bash", input: { command: "touch ran.txt" } },
    { text: "done" },
  ]);
  const cwd = mkdtempSync(join(tmpdir(), "intercept-"));
  try {
    mkdirSync(join(cwd, ".claude"));
    const own = join(cwd, ".claude", "settings.local.json");
    writeFileSync(own, JSON.stringify(local));
    const out = await runAgainst(mock.url, {
      task: "push",
      cwd,
      model: "claude-sonnet-5-5",
      allowedTools: ["Bash"],
      settingsFile: laid(cwd, adjust),
      timeoutMs: 120_000,
    });
    const [call] = parseClaudeRun(out).toolCalls;
    return { ran: existsSync(join(cwd, "ran.txt")), call };
  } finally {
    mock.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}

gate(
  "a denied call never runs, and the model reads the reason without the hook's command",
  async () => {
    const { ran, call } = await pushIn({});
    // Guards (P0): the shipped binary honours the hook's answer.
    expect(ran).toBe(false);
    // Guards: the deny is read as a refusal, never as a command that broke.
    expect(call?.outcome.state).toBe("denied");
    // Guards (P1): the model reads the reason, after the harness's own words
    // for a refusal, and no `[command]` of the hook that gave it.
    expect(call?.resultText.endsWith(REASON)).toBe(true);
    expect(call?.resultText).not.toContain("[");
  },
);

gate(
  "a project that turns every hook off does not turn the deny off",
  async () => {
    const off = { disableAllHooks: true };
    const { ran, call } = await pushIn(off);
    // Guards (P0, #1367): the intercepted command would really run.
    expect(ran).toBe(false);
    expect(call?.outcome.state).toBe("denied");
    // Guards: the setting does stop every hook of a run that does not answer
    // it, so the refusal in `eval-kit-hooks-off.ts` is about a real thing.
    // A cloud session (`CLAUDE_CODE_REMOTE`) keeps the hooks of `--settings`
    // whatever the project says (seen on 2.1.358), so this run is not one.
    vi.stubEnv("CLAUDE_CODE_REMOTE", undefined);
    const unanswered = await pushIn(off, (s) => omit(s, ["disableAllHooks"]));
    expect(unanswered.ran).toBe(true);
  },
);
