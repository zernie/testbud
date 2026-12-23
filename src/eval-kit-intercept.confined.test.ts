/**
 * A request's `interceptTools` delivered INSIDE the sandbox (`./eval-kit-intercept.ts`).
 *
 * The default run is confined (srt), so the deny hook the live port writes
 * runs inside the agent's sandbox: with the agent's env, HOME, working
 * directory and writable dirs. A hook that cannot reach this node, the built
 * `cli.js` or its list file there answers no deny, and the harness then RUNS the
 * tool: a silent fail-open on the default path. So this drives the live port
 * as an eval does, on the real confiner, and swaps only the process: where the
 * agent would start, the confiner runs each hook the laid settings register,
 * in the agent's own confined request, with a synthesized event on stdin (as
 * `runHook` does on the host). The verdict is read off the hook's answer. No model.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ConfineRequest, ConfineResult } from "./core/confine.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import { normalizeHooks } from "./core/hook-normalize.js";
import {
  boxedRunner,
  confinedPortOn,
  loggedInDefaults,
  scrubModelHosts,
  SILENT,
  usableConfiner,
  type Usable,
} from "./eval-kit-confined.test-support.js";
import { RUN_SETTINGS_FILE, testbudCliOn } from "./eval-kit-intercept.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { decideHook, parseHookOutput } from "./run-hook.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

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

/** One hook run inside the sandbox: whether it launched and denied, its exit code, and whether its answer said `bytes`. */
interface Delivered {
  readonly what: string;
  readonly launched: boolean;
  readonly denied: boolean;
  readonly exitCode: string;
  readonly said: boolean;
}

const outcome = (what: string, r: ConfineResult, bytes: string): Delivered =>
  r.launched
    ? {
        what,
        launched: true,
        denied: decideHook(r.status ?? 1, parseHookOutput(r.stdout)).blocked,
        exitCode: String(r.status),
        said: r.stdout.includes(bytes),
      }
    : {
        what,
        launched: false,
        denied: false,
        exitCode: r.stderr,
        said: false,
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

scrubModelHosts();

/** `REQUEST` run on `adapter`'s confined port, its agent swapped for its hooks. */
async function confinedRun(adapter: HarnessAdapter, event: string) {
  const delivered: Delivered[] = [];
  const asked: ConfineRequest[] = [];
  const seen = { delivered, asked };
  const runner = boxedRunner(
    hookDrivingConfiner(usableConfiner(), event, seen),
  );
  const { port } = await confinedPortOn(adapter, runner.run);
  const done = port.run(REQUEST, () => Promise.resolve(), uncancelled());
  return { ...seen, calls: runner.calls, done };
}

sharedSuite("a request's interceptTools inside the sandbox", (adapter) => {
  it(
    "the deny hook the port lays denies a matched call inside the agent's confined request, or the request is refused",
    { timeout: 60_000 },
    async () => {
      const how = (await loggedInDefaults(adapter)).experimental_interceptTools;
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
      expect(run.delivered).toEqual([
        // Guards (P0): inside the sandbox the hook reaches node, the CLI entry and its list, and answers a deny with the reason.
        {
          what: "push",
          launched: true,
          denied: true,
          exitCode: "0",
          said: true,
        },
        // Guards: a call the `when` does not match runs, inside the sandbox too.
        {
          what: "ls",
          launched: true,
          denied: false,
          exitCode: "0",
          said: false,
        },
      ]);
    },
  );
});
