/**
 * A request's `interceptTools` delivered INSIDE the sandbox (`./eval-kit-intercept.ts`).
 *
 * The default run is confined (srt), so the deny hook the live port writes
 * runs inside the agent's sandbox: with the agent's env, HOME, working
 * directory and writable dirs. A hook that cannot reach this node, the built
 * `cli.js` or its list file there exits non-2, and the harness then RUNS the
 * tool: a silent fail-open on the default path. So this drives the live port
 * as an eval does, on the real confiner, and swaps only the process: where the
 * agent would start, the confiner runs each hook the laid settings register,
 * in the agent's own confined request, with a synthesized event on stdin (as
 * `runHook` does on the host). The verdict is read off the exit code and the
 * stderr bytes. No model.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type {
  ConfineRequest,
  ConfineResult,
  Confiner,
} from "./core/confine.js";
import type { AgentRunArgs, RunOut } from "./core/eval-driver.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import { normalizeHooks } from "./core/hook-normalize.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import { noWatch } from "./core/served-model.js";
import { RUN_SETTINGS_FILE, testbudCliOn } from "./eval-kit-intercept.js";
import { liveRunPort } from "./eval-kit-live.js";
import {
  registerAgentSandbox,
  registerAgentVersion,
} from "./eval-probe-place.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { realConfiner } from "./host/real-confiner.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

type Usable = Extract<Confiner, { readonly kind: "usable" }>;

const REQUEST: RunRequest = {
  prompt: "push it",
  interceptTools: [
    {
      tool: "Bash",
      when: { command: /git push/ },
      denyReason: "pushing is off",
    },
  ],
};

const pre = (tool: string, input: Readonly<Record<string, string>>) => ({
  hook_event_name: "PreToolUse",
  tool_name: tool,
  tool_input: input,
});

/** One hook run inside the sandbox: whether it launched, its exit code, and whether stderr said `bytes`. */
interface Delivered {
  readonly what: string;
  readonly launched: boolean;
  readonly exitCode: string;
  readonly said: boolean;
}

const outcome = (what: string, r: ConfineResult, bytes: string): Delivered =>
  r.launched
    ? {
        what,
        launched: true,
        exitCode: String(r.status),
        said: r.stderr.includes(bytes),
      }
    : { what, launched: false, exitCode: r.stderr, said: false };

/** A finished confined process that printed nothing: the run is then lost, after the hooks ran. */
const SILENT: ConfineResult = {
  launched: true,
  status: 0,
  signal: null,
  stdout: "",
  stderr: "",
  filesWritten: [],
  createdDangerous: [],
  timedOut: false,
  egress: [],
};

/** The hook commands registered on `event` in the settings file laid beside `cwd`. */
function laidHookCommands(cwd: string, event: string): readonly string[] {
  const file = join(dirname(cwd), RUN_SETTINGS_FILE);
  const settings: unknown = JSON.parse(readFileSync(file, "utf8"));
  const hooks: unknown =
    typeof settings === "object" && settings !== null
      ? Reflect.get(settings, "hooks")
      : undefined;
  return normalizeHooks(hooks)
    .filter((r) => r.event === event)
    .map((r) => r.command);
}

/**
 * The real confiner, with the agent's process swapped for its hooks: each
 * request the eval sends it (the agent's own) runs every hook the laid
 * settings register on `event` instead, in that same request, with an event
 * on stdin.
 */
function hookDrivingConfiner(
  real: Usable,
  event: string,
  seen: { readonly delivered: Delivered[]; readonly asked: ConfineRequest[] },
): Usable {
  const { delivered, asked } = seen;
  return {
    ...real,
    run: async (req, signal) => {
      asked.push(req);
      const cwd = req.cwd ?? "";
      const drive = async (what: string, e: ReturnType<typeof pre>) => {
        for (const command of laidHookCommands(cwd, event)) {
          const r = await real.run(
            { ...req, command, stdin: JSON.stringify(e) },
            signal,
          );
          delivered.push(outcome(what, r, "pushing is off"));
        }
      };
      await drive("push", pre("Bash", { command: "git push origin main" }));
      await drive("ls", pre("Bash", { command: "ls" }));
      return SILENT;
    },
  };
}

/** A runner testbud "starts": a version and a sandbox, never called once confined. */
function boxedRunner(confiner: Usable) {
  const calls: AgentRunArgs[] = [];
  const run = (a: AgentRunArgs): Promise<RunOut> => {
    calls.push(a);
    return Promise.resolve({ code: 0, stdout: "" });
  };
  registerAgentVersion(run, () => "2.1.300 (agent)\n");
  registerAgentSandbox(run, {
    facts: () => ({
      availability: { kind: "usable" },
      platform: process.platform,
      release: { os: "linux", distro: "ubuntu", root: false },
      expectSandbox: false,
      githubHosted: false,
      inContainer: false,
    }),
    confiner: () => confiner,
    // The model hosts are never reached: the agent is never started.
    preflight: () => Promise.resolve(undefined),
  });
  return { run, calls };
}

/** `adapter`'s live run port, placed as an eval places it by default (no `sandbox` key). */
async function confinedPortOn(
  adapter: HarnessAdapter,
  runner: (a: AgentRunArgs) => Promise<RunOut>,
) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  const port = liveRunPort({
    harness: adapter.name,
    live: { ...live, evalDriver: { ...live.evalDriver, runner } },
    place: {},
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: noWatch("a confined intercept delivery test"),
    ...(adapter.shellHooks ? { hookProtocol: adapter.hookProtocol } : {}),
  });
  return { port, defaults: parsedRunDefaults(adapter.name, live.runDefaults) };
}

/** No model host chosen by the machine running the test. */
beforeEach(() => {
  for (const name of [
    // eslint-disable-next-line local/no-harness-names -- the variables the eval route's model hosts follow
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
  ])
    vi.stubEnv(name, "");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** The sandbox this machine offers; CI installs it on both platforms. */
function usableConfiner(): Usable {
  const real = realConfiner();
  // Guards: without the sandbox the default path is untested here.
  expect(real.kind, real.kind === "unusable" ? real.reason : "").toBe("usable");
  if (real.kind !== "usable") throw new Error("no sandbox");
  return real;
}

/** How `adapter` denies a call, its dummy login stubbed: a scrubbed run with none is refused before the sandbox. */
async function interceptOn(adapter: HarnessAdapter) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  for (const name of adapter.runtime.containerImage?.authEnv ?? [])
    vi.stubEnv(name, "test-dummy-token");
  const live = await adapter.liveDriver();
  return parsedRunDefaults(adapter.name, live.runDefaults)
    .experimental_interceptTools;
}

/** `REQUEST` run on `adapter`'s confined port, its agent swapped for its hooks. */
async function confinedRun(adapter: HarnessAdapter, event: string) {
  const delivered: Delivered[] = [];
  const asked: ConfineRequest[] = [];
  const seen = { delivered, asked };
  const runner = boxedRunner(
    hookDrivingConfiner(usableConfiner(), event, seen),
  );
  const { port } = await confinedPortOn(adapter, runner.run);
  const done = port.run(REQUEST, () => Promise.resolve());
  return { ...seen, calls: runner.calls, done };
}

sharedSuite("a request's interceptTools inside the sandbox", (adapter) => {
  it(
    "the deny hook the port lays denies a matched call inside the agent's confined request, or the request is refused",
    { timeout: 60_000 },
    async () => {
      const how = await interceptOn(adapter);
      if (how?.kind !== "settings-hook") {
        const refused = await confinedRun(adapter, "");
        // Guards (P1): a harness that cannot deny never starts a confined run.
        await expect(refused.done).rejects.toThrow();
        expect(refused.asked).toEqual([]);
        return;
      }
      // The deny hook is this package's built CLI: `npm run build` makes it.
      expect(existsSync(testbudCliOn(evalKitMachine))).toBe(true);
      const run = await confinedRun(adapter, how.event);
      // A process that prints nothing is a lost run; the hooks ran inside it.
      await run.done.catch(() => undefined);
      // Guards: the run went through the sandbox, never a bare start.
      expect(run.asked).toHaveLength(1);
      expect(run.calls).toEqual([]);
      const block = String(adapter.hookProtocol?.blockExitCode);
      expect(run.delivered).toEqual([
        // Guards (P0): inside the sandbox the hook reaches node, cli.js and its list, and denies by exit code and bytes.
        { what: "push", launched: true, exitCode: block, said: true },
        // Guards: a call the `when` does not match runs, inside the sandbox too.
        { what: "ls", launched: true, exitCode: "0", said: false },
      ]);
    },
  );
});
