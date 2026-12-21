/**
 * The live run port of the six-concept eval: one engine request through the
 * harness's own eval driver (the runner and parser `measureTriggerRate`
 * uses), placed the way a measurement is placed, and handed to the scorer as
 * a `Run`. Every case runs on every registered harness, with a fake runner in
 * place of the binary: no model, no key, the adapter's real parser.
 */
import { expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as Result from "effect/Result";

import type { HarnessAdapter } from "./core/adapter.js";
import type {
  AgentRunArgs,
  EvalDriver,
  ModelOutputParser,
  RunOut,
} from "./core/eval-driver.js";
import { scorer } from "./core/eval-kit/def.js";
import { LostRun, type RunPort } from "./core/eval-kit/execute.js";
import type { EvalCapability } from "./core/live-driver.js";
import { fakeIo, uncancelled } from "./core/eval-kit/fake-run.test-support.js";
import { plan } from "./core/eval-kit/plan.js";
import type { Run, RunRequest } from "./core/eval-kit/run.js";
import { makeTmpDir } from "./core/tmp-root.js";
import { kitInputReader } from "./eval-kit-inputs.js";
import { liveRunPort, type LivePortOptions } from "./eval-kit-live.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { experimental_setupFailure } from "./core/start-failure.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { servedLedger } from "./core/served-model.js";
import { testProc } from "./eval.test-support.js";

/** The live driver of `adapter`. */
async function liveOf(adapter: HarnessAdapter) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  return adapter.liveDriver();
}

/** The port of `adapter`, its runner replaced by `runner`. */
async function portOf(
  adapter: HarnessAdapter,
  runner: (a: AgentRunArgs) => Promise<RunOut>,
  patch: Partial<LivePortOptions> = {},
) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  const live = await adapter.liveDriver();
  return liveRunPort({
    runtime: adapter.runtime,
    live: { ...live, evalDriver: { ...live.evalDriver, runner } },
    place: { sandbox: { dangerouslyUnsandboxed: "unit test: a fake runner" } },
    host: undefined,
    proc: testProc(),
    machine: evalKitMachine,
    declaredHooks: () => [],
    served: servedLedger(),
    ...patch,
  });
}

const silent = (): Promise<RunOut> => Promise.resolve({ code: 0, stdout: "" });

/** Run `request` through `port` and keep what the scorer saw, read while live. */
async function seen<T>(
  port: Awaited<ReturnType<typeof portOf>>,
  request: RunRequest,
  read: (run: Run) => T,
): Promise<T> {
  await port.begin?.(1);
  return port.run(request, (run) => Promise.resolve(read(run)), uncancelled());
}

const reportCases = (adapter: HarnessAdapter): void => {
  it("a run that printed nothing reports no usage and no turn count, never 0", async () => {
    const port = await portOf(adapter, silent);
    const run = await seen(port, { prompt: "hi" }, (r) => r);
    // Guards (P0): an unreported cost or turn count is never a free, zero-turn run.
    expect(run.usage.costUsd.state).toBe("unreported");
    expect(run.usage.tokens.state).toBe("unreported");
    expect(run.usage.cacheTokens.state).toBe("unreported");
    expect(run.turns.state).toBe("unreported");
    // Guards: the duration is the engine's own clock, which every run has.
    expect(Number.isFinite(run.usage.durationMs)).toBe(true);
  });

  it("a run with no stream says its tool calls were not captured, never none", async () => {
    const port = await portOf(adapter, silent);
    const calls = await seen(port, { prompt: "hi" }, (r) => r.toolCalls);
    // Guards (P0): "the agent used no tool" is never read off a run nothing captured.
    expect(calls.observable).toBe(false);
  });

  it("hands the harness's runner the request as the plan resolved it", async () => {
    const calls: AgentRunArgs[] = [];
    const port = await portOf(adapter, (a) => {
      calls.push(a);
      return silent();
    });
    await seen(
      port,
      { prompt: "do it", model: "def-model", tools: ["Read"], timeoutMs: 1234 },
      () => undefined,
    );
    // Guards: the request reaches the driver the adapter declares, not a second runner.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      task: "do it",
      model: "def-model",
      tools: ["Read"],
      timeoutMs: 1234,
    });
  });
};

/** A plugin dir with one skill, `greet`. */
function greetPlugin(): string {
  const dir = makeTmpDir("kit-plugin");
  mkdirSync(join(dir, "skills", "greet"), { recursive: true });
  writeFileSync(
    join(dir, "skills", "greet", "SKILL.md"),
    "---\nname: greet\ndescription: Greets.\n---\nbody\n",
  );
  return dir;
}

const pluginCases = (adapter: HarnessAdapter): void => {
  it("installs every plugin dir a request names, one or several", async () => {
    const calls: AgentRunArgs[] = [];
    const port = await portOf(adapter, (a) => {
      calls.push(a);
      return silent();
    });
    const [a, b] = [greetPlugin(), greetPlugin()];
    await seen(port, { prompt: "p", plugin: a }, () => undefined);
    await seen(port, { prompt: "p", plugin: [a, b] }, () => undefined);
    // Guards: a list of plugins reaches the runner whole, never only its first dir.
    expect(calls.map((c) => c.pluginDirs)).toEqual([[a], [a, b]]);
  });
};

sharedSuite("live run port: the plugins a request installs", pluginCases);

/**
 * A parser in the port's earlier spelling: `turns` a number, `usage` the
 * plain-number `EvalUsage`, and `costObserved` saying whether the cost was
 * written. The rest of its result is the adapter's own.
 */
const earlierShape =
  (honest: ModelOutputParser, costObserved?: boolean): ModelOutputParser =>
  (out) => ({
    ...honest(out),
    turns: 3,
    usage: {
      costUsd: 0.05,
      durationMs: 999_999,
      inputTokens: 10,
      outputTokens: 20,
      cacheCreationTokens: 1,
      cacheReadTokens: 2,
    },
    // Absent means true; spelled out, so a built-in parser's own flag is not inherited.
    costObserved: costObserved ?? true,
  });

const earlierShapeCases = (adapter: HarnessAdapter): void => {
  /** What the scorer sees when the adapter's parser is in the earlier spelling. */
  const scored = async (costObserved?: boolean): Promise<Run> => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const live = await adapter.liveDriver();
    const parse = earlierShape(live.evalDriver.parse, costObserved);
    const port = await portOf(adapter, silent, {
      live: {
        ...live,
        evalDriver: { ...live.evalDriver, runner: silent, parse },
      },
    });
    return seen(port, { prompt: "hi" }, (r) => r);
  };

  it("a parser in the earlier spelling reports its numbers as reported facts", async () => {
    const run = await scored();
    // Guards: an earlier parser's turn count and spend reach the scorer as reported, as they meant.
    expect(run.turns).toEqual({ state: "reported", value: 3 });
    expect(run.usage.costUsd).toEqual({ state: "reported", value: 0.05 });
    expect(run.usage.tokens).toEqual({
      state: "reported",
      value: { input: 10, output: 20 },
    });
    expect(run.usage.cacheTokens).toEqual({
      state: "reported",
      value: { creation: 1, read: 2 },
    });
    // Guards: the duration is the engine's clock, never the parser's.
    expect(run.usage.durationMs).not.toBe(999_999);
  });

  it("an earlier parser's `costObserved: false` is an unreported cost, never a free run", async () => {
    const run = await scored(false);
    // Guards (P0): the 0-or-whatever cost of an unobserved run is never read as spent.
    expect(run.usage.costUsd.state).toBe("unreported");
    expect(run.usage.tokens.state).toBe("reported");
    expect((await scored(true)).usage.costUsd.state).toBe("reported");
  });
};

const treeCases = (adapter: HarnessAdapter): void => {
  it("lays out the project's files, reads what the agent wrote, and removes the tree after", async () => {
    let cwd = "";
    const port = await portOf(adapter, (a) => {
      cwd = a.cwd;
      writeFileSync(join(a.cwd, "out.txt"), "written");
      mkdirSync(join(a.cwd, "a-dir"));
      return silent();
    });
    const read = await seen(
      port,
      { prompt: "p", project: { files: { "in/a.txt": "given" } } },
      async (run) =>
        Promise.all(
          ["in/a.txt", "out.txt", "nope", "a-dir"].map(
            async (p) => (await run.file(p)).state,
          ),
        ),
    );
    // Guards: the scorer reads the run's own tree while it is live, and a
    // file it cannot read is never the same answer as no file.
    expect(read).toEqual(["present", "present", "absent", "unreadable"]);
    // Guards: nothing of a run outlives it.
    expect(existsSync(cwd)).toBe(false);
  });

  it("refuses a file path outside the run's tree", async () => {
    const port = await portOf(adapter, silent);
    // Guards: `run.file` reads the run, never the machine.
    await expect(
      seen(port, { prompt: "p" }, (run) => run.file("../../etc/passwd")),
    ).rejects.toThrow();
  });
};

const copyCases = (adapter: HarnessAdapter): void => {
  it("copies a project directory through the injected copy, and refuses one without it", async () => {
    const src = makeTmpDir("kit-src");
    mkdirSync(join(src, "d"));
    writeFileSync(join(src, "d", "f.txt"), "from the repo");
    const copied: string[] = [];
    const port = await portOf(adapter, silent, {
      machine: {
        ...evalKitMachine,
        copyProject: (project, dest) => {
          copied.push(project.kind === "repo" ? project.dir : "fixture");
          mkdirSync(join(dest, "d"), { recursive: true });
          writeFileSync(join(dest, "d", "f.txt"), "from the repo");
          return Result.succeed("digest");
        },
      },
    });
    const text = await seen(port, { prompt: "p", project: src }, (run) =>
      run.file("d/f.txt"),
    );
    // Guards: a project dir is copied by the machine's own copy, never read in place.
    expect(text).toEqual({ state: "present", text: "from the repo" });
    expect(copied).toEqual([src]);
    const bare = await portOf(adapter, silent, {
      machine: { ...evalKitMachine, copyProject: undefined },
    });
    await expect(
      seen(bare, { prompt: "p", project: src }, () => undefined),
    ).rejects.toThrow();
  });

  it("writes the request's settings beside the run and names the file", async () => {
    let settings = "";
    const port = await portOf(adapter, (a) => {
      settings =
        a.settingsFile === undefined
          ? ""
          : readFileSync(a.settingsFile, "utf8");
      return silent();
    });
    await seen(
      port,
      { prompt: "p", settings: { permissions: { allow: ["Read"] } } },
      () => undefined,
    );
    // Guards: a declared setting reaches the runner, not a dropped key.
    expect(JSON.parse(settings)).toEqual({ permissions: { allow: ["Read"] } });
  });
};

const asyncShCases = (adapter: HarnessAdapter): void => {
  it("`sh` returns before its command ends, and its promise refuses a field read un-awaited", async () => {
    const allowed = await portOf(adapter, silent, {
      unconfinedSh: { reason: "unit test" },
    });
    const seenSh = await seen(allowed, { prompt: "p" }, async (run) => {
      const started = Date.now();
      const pending = run.sh("sleep 0.4; echo late");
      const callMs = Date.now() - started;
      const unawaited = (): unknown => Reflect.get(pending, "state");
      return { callMs, unawaited, done: await pending };
    });
    // Guards: a scorer's command does not block the event loop, so other
    // trials keep running and their durations stay their own.
    expect(seenSh.callMs).toBeLessThan(300);
    expect(seenSh.done).toEqual({
      state: "exited",
      exitCode: 0,
      stdout: "late",
    });
    // Guards: a JS scorer that forgot `await` fails by name, never reads undefined.
    expect(seenSh.unawaited).toThrow("run.sh returns a Promise: await it");
  });
};

const placeCases = (adapter: HarnessAdapter): void => {
  it("does not run `sh` on the host without unconfinedSh, and does with it", async () => {
    const refused = await portOf(adapter, silent);
    const r1 = await seen(refused, { prompt: "p" }, (run) => run.sh("echo hi"));
    // Guards (P0): a command that may run the agent's file never runs unconfined unasked.
    expect(r1.state).toBe("not-started");
    expect(r1.state === "not-started" && r1.why).toMatch(/unconfinedSh/);
    const allowed = await portOf(adapter, silent, {
      unconfinedSh: { reason: "unit test" },
    });
    const r2 = await seen(allowed, { prompt: "p" }, (run) => run.sh("echo hi"));
    // Guards: only a command that RAN has an exit code.
    expect(r2).toEqual({ state: "exited", exitCode: 0, stdout: "hi" });
    const r3 = await seen(allowed, { prompt: "p" }, (run) => run.sh("exit 3"));
    expect(r3).toMatchObject({ state: "exited", exitCode: 3 });
  });

  it("a run the harness says errored is lost, never scored", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const live = await adapter.liveDriver();
    const port = await portOf(adapter, silent, {
      live: {
        ...live,
        evalDriver: {
          ...live.evalDriver,
          runner: silent,
          runError: () => "rate limited",
        },
      },
    });
    let scored = false;
    // Guards: an errored turn is not a miss: the engine records it as a lost run.
    await expect(
      seen(port, { prompt: "p" }, () => {
        scored = true;
      }),
    ).rejects.toThrow(/rate limited/);
    expect(scored).toBe(false);
  });
};

/** A run that did not complete, as a runner hands it back. */
const UNFINISHED: Readonly<Record<string, RunOut>> = {
  "a crash with no error event (exit 101)": {
    code: 101,
    stdout: "",
    stderr: "panic: stream closed",
  },
  "a run the timeout killed": {
    code: -1,
    signal: "SIGKILL",
    stdout: "",
    timedOut: true,
  },
};

const lossCases = (adapter: HarnessAdapter): void => {
  for (const [what, out] of Object.entries(UNFINISHED)) {
    it(`${what} is lost even when the driver's runError calls it clean`, async () => {
      if (!adapter.harnessTesting) throw new Error("not a live adapter");
      const live = await adapter.liveDriver();
      const runner = (): Promise<RunOut> => Promise.resolve(out);
      const port = await portOf(adapter, runner, {
        live: {
          ...live,
          evalDriver: { ...live.evalDriver, runner, runError: () => null },
        },
      });
      let scored = false;
      const lost: unknown = await seen(port, { prompt: "p" }, () => {
        scored = true;
      }).catch((e: unknown) => e);
      // Guards (P0): a driver's hook can only add a loss, never clear one the process facts decided.
      expect(lost).toBeInstanceOf(LostRun);
      expect(scored).toBe(false);
      // Guards: the dropped run says what ended it as a type, not only in prose.
      expect(lost instanceof LostRun && lost.cause.kind).not.toBe("run-failed");
    });

    it(`${what} is lost on a third-party driver with no runError`, async () => {
      if (!adapter.harnessTesting) throw new Error("not a live adapter");
      const live = await adapter.liveDriver();
      const runner = (): Promise<RunOut> => Promise.resolve(out);
      // A driver written against the port before `runError` existed: a runner and a parser.
      const thirdParty: EvalDriver = { runner, parse: live.evalDriver.parse };
      const port = await portOf(adapter, runner, {
        live: { ...live, evalDriver: thirdParty },
      });
      // Guards (P0): loss is decided from facts every run has, not by an optional hook.
      await expect(seen(port, { prompt: "p" }, () => "scored")).rejects.toThrow(
        /lost/,
      );
    });
  }
};

sharedSuite("live run port: a run that did not complete is lost", lossCases);

/** What `port` threw for one run, or "scored" when it did not throw. */
const outcome = (port: Awaited<ReturnType<typeof portOf>>): Promise<unknown> =>
  seen(port, { prompt: "p" }, () => "scored").catch((e: unknown) => e);

const startCases = (adapter: HarnessAdapter): void => {
  it("a runner's setup refusal is a lost run with its cause, billed nothing", async () => {
    const refusing = (): Promise<RunOut> =>
      Promise.reject(experimental_setupFailure("effort is not supported"));
    const lost = await outcome(await portOf(adapter, refusing));
    // Guards (P0): the engine reads the cause off the run, so a refusal every
    // run meets stops the eval instead of failing each trial.
    expect(lost).toBeInstanceOf(LostRun);
    expect(lost instanceof LostRun && lost.cause).toEqual({
      kind: "setup-failed",
    });
    expect(lost instanceof LostRun && lost.message).toContain(
      "effort is not supported",
    );
  });

  it("any other throw of the runner is left as thrown", async () => {
    const boom = new Error("boom");
    const lost = await outcome(
      await portOf(adapter, () => Promise.reject(boom)),
    );
    expect(lost).toBe(boom);
  });

  it("a runner's own not-started carries its spawn code to the cause", async () => {
    const missing = (): Promise<RunOut> =>
      Promise.resolve({
        code: -1,
        stdout: "",
        experimental_notStarted: { why: "spawn ENOENT", code: "ENOENT" },
      });
    const lost = await outcome(await portOf(adapter, missing));
    // Guards: the code decides how far the loss reaches (`lossScope`).
    expect(lost instanceof LostRun && lost.cause).toEqual({
      kind: "not-started",
      code: "ENOENT",
    });
  });
};

sharedSuite("live run port: a run that never reached the model", startCases);

const refusalCases = (adapter: HarnessAdapter): void => {
  /** What a stubbed request on `adapter` comes to, with `live` patched by `patch`. */
  const stubbed = async (patch: { readonly installsStubs?: boolean } = {}) => {
    const live = await liveOf(adapter);
    const evalDriver = { ...live.evalDriver, runner: silent };
    const patched = { ...live, evalDriver, ...patch };
    const port = await portOf(adapter, silent, { live: patched });
    return seen(
      port,
      { prompt: "p", plugin: greetPlugin(), stubSkillBodies: true },
      () => "ran",
    );
  };

  it("refuses stubbed skill bodies on a third-party driver that installs the real ones", async () => {
    // Guards: a request the driver cannot honour is refused, never run as something else.
    await expect(stubbed({ installsStubs: false })).rejects.toThrow(
      /installs the real skill bodies/,
    );
  });

  it("runs stubbed skill bodies on the harness's own driver", async () => {
    // Guards: every built-in driver installs stubs, so a trigger-rate request runs on each harness.
    await expect(stubbed()).resolves.toBe("ran");
  });

  it("refuses a docker env before any run", async () => {
    const port = await portOf(adapter, silent, {
      place: { env: { kind: "docker" } },
    });
    // Guards: the place is parsed before a token is spent.
    await expect(port.begin?.(1)).rejects.toThrow();
  });
};

const inputCases = (adapter: HarnessAdapter): void => {
  /** A plugin named `plug` with one skill, `greet`. */
  const plugin = (): string => {
    const dir = makeTmpDir("kit-plugin");
    const manifest = join(dir, adapter.layout.manifestPath);
    mkdirSync(dirname(manifest), { recursive: true });
    writeFileSync(manifest, JSON.stringify({ name: "plug" }));
    mkdirSync(join(dir, "skills", "greet"), { recursive: true });
    writeFileSync(
      join(dir, "skills", "greet", "SKILL.md"),
      "---\nname: greet\ndescription: Greets.\n---\nbody\n",
    );
    return dir;
  };

  it("spells each skill id as the harness's live driver spells it", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const live = await adapter.liveDriver();
    const io = kitInputReader(evalKitMachine, live);
    // Guards (P0): a skill id spelled by the app, not the adapter, never matches a fire on the other harness.
    expect(io.skillIds(plugin())).toEqual([
      live.skillId?.("greet", { name: "plug" }) ?? "greet",
    ]);
  });

  it("reads a skill id from the driver it is handed, and the bare name without one", () => {
    const dir = plugin();
    const asked: string[] = [];
    const spelled = kitInputReader(evalKitMachine, {
      skillId: (skill) => {
        asked.push(skill);
        return `spelled:${skill}`;
      },
    });
    // Guards: the reader asks the driver; a driver that does not say leaves the bare name.
    expect(spelled.skillIds(dir)).toEqual(["spelled:greet"]);
    expect(asked).toEqual(["greet"]);
    expect(kitInputReader(evalKitMachine, {}).skillIds(dir)).toEqual(["greet"]);
  });
};

const capabilityCases = (adapter: HarnessAdapter): void => {
  /** The plan of an eval whose score requires `needs`, on `port`. */
  const planned = (port: RunPort, needs: readonly EvalCapability[]) =>
    plan(
      {
        cases: () => [{}],
        trials: 1,
        task: () => ({ prompt: "p" }),
        score: scorer({ id: "t:needs", requires: needs }, () => 1),
        report: () => ({}),
      },
      fakeIo(),
      port,
    );

  it("an eval requiring a capability the harness lacks is refused before any run", async () => {
    const port = await portOf(adapter, silent);
    const offered = port.capabilities ?? [];
    // Guards: every harness that runs a skill can at least tell, by inference, that it fired.
    expect(offered).toContain("skillFiringInferred");
    // Guards: a piece needing only what the harness offers plans.
    expect("plan" in planned(port, offered)).toBe(true);
    // Guards (P1): a piece needing what the harness lacks never spends a run.
    expect("why" in planned(port, [...offered, "t:notACapability"])).toBe(true);
  });

  it("the selection matrix runs only where WHICH skill fired is an event", async () => {
    const port = await portOf(adapter, silent);
    const live = await liveOf(adapter);
    // Guards (P1): an inferred firing never scores a matrix of which skill took which prompt.
    expect("plan" in planned(port, ["skillFiring"])).toBe(
      live.firing.kind === "event",
    );
  });

  it("an inferred firing reaches the scorer with its caveat", async () => {
    const live = await liveOf(adapter);
    const parse: ModelOutputParser = (out) => ({
      ...live.evalDriver.parse(out),
      skills: { observable: true, fired: [] },
    });
    const port = await portOf(adapter, silent, {
      live: {
        ...live,
        evalDriver: { ...live.evalDriver, runner: silent, parse },
      },
    });
    const skills = await seen(port, { prompt: "p" }, (r) => r.skills);
    // Guards: a deduced firing is never shown as observed.
    expect(skills.observable && skills.inferred !== undefined).toBe(
      live.firing.kind === "inferred",
    );
  });
};

sharedSuite("the six-concept eval's live run port", (adapter) => {
  reportCases(adapter);
  capabilityCases(adapter);
  earlierShapeCases(adapter);
  treeCases(adapter);
  copyCases(adapter);
  placeCases(adapter);
  asyncShCases(adapter);
  refusalCases(adapter);
  inputCases(adapter);
});
