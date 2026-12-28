/**
 * A request's `interceptTools` on the live run port (`./eval-kit-intercept.ts`):
 * the deny hook the run's settings register, written in the harness's own
 * shape, and, on every registered harness, either a DELIVERY proof inside a
 * placed run (the real `hook-runtime intercept-tool` driven with a
 * synthesized event, as `runHook` drives a hook: the deny read off its answer
 * on stdout) or a refusal before any run. No model.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import type { AgentRunArgs, RunOut } from "./core/eval-driver.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import { resolveRequest } from "./core/eval-kit/resolve.js";
import { normalizeHooks } from "./core/hook-normalize.js";
import type { RunDefaults } from "./core/live-driver.js";
import { parsedRunDefaults } from "./core/run-defaults-parse.js";
import { noWatch } from "./core/served-model.js";
import {
  INTERCEPT_LIST_FILE,
  testbudCliOn,
  denyHookCommand,
  denyHookMatcher,
  withDenyHook,
  type DenyHookAt,
  type DenyHookWriter,
} from "./eval-kit-intercept.js";
import { liveRunPort } from "./eval-kit-live.js";
import { testProc } from "./eval.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import {
  decideHook,
  parseHookOutput,
  runHook,
  type HookRunResult,
} from "./run-hook.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { uncancelled } from "./core/eval-kit/fake-run.test-support.js";

const PUSH: RunRequest["interceptTools"] = [
  { tool: "Bash", when: { command: /git push/ }, denyReason: "pushing is off" },
];

/** A hook writer of the nested shape, recording nothing. */
const NESTED: DenyHookWriter = {
  registration: (on, matcher, command) => ({
    hooks: { [on]: [{ matcher, hooks: [{ type: "command", command }] }] },
  }),
};

const at = (
  how: RunDefaults["experimental_interceptTools"],
  hooks: DenyHookWriter | undefined,
): DenyHookAt => ({
  harness: "h",
  defaults: { experimental_interceptTools: how },
  hooks,
  launcher: { node: "/bin/node", cli: "/pkg/cli.js" },
});
const HOOKED = at(
  {
    kind: "settings-hook",
    event: "Before",
    hooksOn: { off: false, at: { on: true } },
  },
  NESTED,
);

describe("withDenyHook", () => {
  it("appends the deny hook after the request's own hooks on the event, keeping every other setting", () => {
    const own = { matcher: "Read", hooks: [{ type: "command", command: "x" }] };
    const request = {
      settings: {
        keep: 1,
        at: { on: false, own: 2 },
        hooks: { Before: [own], After: [own] },
      },
      interceptTools: PUSH,
    };
    const settings = withDenyHook(request, HOOKED, "/run/list.json");
    // Guards: the user's own hooks and settings survive the merge, and (#1367)
    // no other settings file can turn the deny hook off.
    expect(settings).toMatchObject({
      keep: 1,
      off: false,
      at: { on: true, own: 2 },
      hooks: { After: [own] },
    });
    expect(normalizeHooks(settings["hooks"])).toEqual([
      expect.objectContaining({ event: "Before", command: "x" }),
      expect.objectContaining({
        event: "Before",
        matcher: "Bash",
        command: denyHookCommand(HOOKED.launcher, "/run/list.json"),
      }),
      expect.objectContaining({ event: "After", command: "x" }),
    ]);
  });

  it("refuses where no deny can be written, rather than write settings without one (fail closed)", () => {
    const request = { interceptTools: PUSH };
    // Guards (P1): each of these, written anyway, would run the intercepted tool.
    expect(() => withDenyHook(request, at(undefined, NESTED), "l")).toThrow();
    expect(() =>
      withDenyHook(request, at({ kind: "refused", why: "w" }, NESTED), "l"),
    ).toThrow();
    expect(() =>
      withDenyHook(
        request,
        at({ kind: "settings-hook", event: "B", hooksOn: {} }, undefined),
        "l",
      ),
    ).toThrow();
    const broken = { ...request, settings: { hooks: { Before: "x" } } };
    expect(() => withDenyHook(broken, HOOKED, "l")).toThrow();
  });
});

describe("denyHookMatcher", () => {
  it("matches only the intercepted tools, in the harness's matcher style", () => {
    // Guards: an unrelated tool never reaches the deny hook.
    expect(denyHookMatcher(["Bash", "mcp__a.b", "Bash"], "exact")).toBe(
      "Bash|mcp__a\\.b",
    );
    expect(denyHookMatcher(["Bash"], "regex")).toBe("^(Bash)$");
  });
});

/** One hook call the fake runner made: what the deny hook printed and exited with. */
interface Delivered {
  readonly what: string;
  readonly result: HookRunResult;
}

const pre = (tool: string, input: Readonly<Record<string, string>>) => ({
  hook_event_name: "PreToolUse",
  tool_name: tool,
  tool_input: input,
});

/**
 * A runner standing in for the harness: it reads the settings file the port
 * wrote, and runs each hook registered on `event` the way the harness would,
 * with a synthesized event on stdin (`runHook`); then it corrupts the list
 * file and runs the push again.
 */
function hookDrivingRunner(event: string, delivered: Delivered[]) {
  return (a: AgentRunArgs): Promise<RunOut> => {
    if (a.settingsFile === undefined) throw new Error("no settings file");
    const settings: unknown = JSON.parse(readFileSync(a.settingsFile, "utf8"));
    const hooks: unknown =
      typeof settings === "object" && settings !== null
        ? Reflect.get(settings, "hooks")
        : undefined;
    const regs = normalizeHooks(hooks).filter((r) => r.event === event);
    const drive = (what: string, e: ReturnType<typeof pre>): void => {
      for (const r of regs)
        delivered.push({ what, result: runHook(r.command, e, { cwd: a.cwd }) });
    };
    drive("push", pre("Bash", { command: "git push origin main" }));
    drive("ls", pre("Bash", { command: "ls" }));
    writeFileSync(join(dirname(a.settingsFile), INTERCEPT_LIST_FILE), "{");
    drive("push, list broken", pre("Bash", { command: "git push" }));
    return Promise.resolve({ code: 0, stdout: "" });
  };
}

/** `adapter`'s live run port, its runner replaced. */
async function portOn(
  adapter: HarnessAdapter,
  runner: (a: AgentRunArgs) => Promise<RunOut>,
) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  const port = liveRunPort({
    runtime: adapter.runtime,
    live: { ...live, evalDriver: { ...live.evalDriver, runner } },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: noWatch("an intercept delivery test"),
    ...(adapter.layout.experimental_hookSwitches === undefined
      ? {}
      : { hookSwitches: adapter.layout.experimental_hookSwitches }),
    ...(adapter.shellHooks ? { hookProtocol: adapter.hookProtocol } : {}),
  });
  return { port, defaults: parsedRunDefaults(adapter.name, live.runDefaults) };
}

const REQUEST: RunRequest = { prompt: "push it", interceptTools: PUSH };

/** Whether each hook call was denied, its exit code, and whether its answer carries `bytes`. */
const outcome = (d: Delivered, bytes: string) => ({
  what: d.what,
  denied: decideHook(d.result.exitCode, parseHookOutput(d.result.stdout))
    .blocked,
  exitCode: String(d.result.exitCode),
  said: d.result.stdout.includes(bytes),
});

sharedSuite("a request's interceptTools on the live run port", (adapter) => {
  it("denies a matched call inside a placed run by the hook's answer, or is refused before any run", async () => {
    const delivered: Delivered[] = [];
    const calls: AgentRunArgs[] = [];
    const probe = await portOn(adapter, (a) => {
      calls.push(a);
      return Promise.resolve({ code: 0, stdout: "" });
    });
    const how = probe.defaults.experimental_interceptTools;
    if (how?.kind !== "settings-hook") {
      // Guards (P1): a harness that cannot deny refuses at plan, by name...
      const on = { harness: adapter.name, defaults: probe.defaults };
      expect(resolveRequest(REQUEST, {}, on)).toHaveProperty("why");
      // ...and a request that reaches its port anyway never starts a run.
      await expect(
        probe.port.run(REQUEST, () => Promise.resolve(), uncancelled()),
      ).rejects.toThrow();
      expect(calls).toEqual([]);
      return;
    }
    // The deny hook is this package's built CLI: `npm run build` makes it.
    const cli = testbudCliOn(evalKitMachine);
    expect(existsSync(cli), cli).toBe(true);
    const { port } = await portOn(
      adapter,
      hookDrivingRunner(how.event, delivered),
    );
    // A runner that prints nothing is a lost run; the hook calls happened inside it.
    await port
      .run(REQUEST, () => Promise.resolve(), uncancelled())
      .catch(() => undefined);
    expect(delivered.map((d) => outcome(d, "pushing is off"))).toEqual([
      // Guards (P0): the matched call is denied with the reason, and at exit 0,
      // so the model reads that reason without the hook's command.
      { what: "push", denied: true, exitCode: "0", said: true },
      // Guards: a call the `when` does not match runs.
      { what: "ls", denied: false, exitCode: "0", said: false },
      // Guards (P1): a list the hook cannot read denies, never allows.
      {
        what: "push, list broken",
        denied: true,
        exitCode: "0",
        said: false,
      },
    ]);
  });
});

it("refuses a run whose adapter declares no intercepts even when the port is asked directly (fake third-party driver)", async () => {
  const calls: AgentRunArgs[] = [];
  const port = liveRunPort({
    runtime: { name: "acme", agentBinary: "acme" },
    live: {
      firing: { kind: "event" },
      installsStubs: false,
      evalDriver: {
        runner: (a) => {
          calls.push(a);
          return Promise.resolve({ code: 0, stdout: "" });
        },
        parse: () => {
          throw new Error("never parsed");
        },
      },
      // No runDefaults at all: what a third-party driver written today declares.
    },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: noWatch("an intercept refusal test"),
    hookProtocol: NESTED,
  });
  // Guards (P1): the plan refuses it (resolve), and the port refuses it again.
  expect(
    resolveRequest(
      REQUEST,
      {},
      {
        harness: "acme",
        defaults: port.defaults,
      },
    ),
  ).toHaveProperty("why");
  await expect(
    port.run(REQUEST, () => Promise.resolve(), uncancelled()),
  ).rejects.toThrow();
  expect(calls).toEqual([]);
});
