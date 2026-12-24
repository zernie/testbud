/**
 * `probePlan` plans a measurement with the runtime of the harness whose agent
 * runs, never a fixed one, and a run placed there gets that harness's login
 * and no other's: its throwaway HOME and its scrubbed env.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { expect, it } from "vitest";

import type { ContainerRunArgs } from "./core/container.js";
import type { AgentRunner } from "./core/eval-driver.js";
import { keptHomePaths } from "./core/run-env.js";
import type { ContainerImageDeclaration } from "./core/runtime.js";
import { makeTmpDir } from "./core/tmp-root.js";
import { spawnAgent, type HostEnv } from "./eval-agent-spawn.js";
import {
  attemptRunner,
  machineFor,
  placedRunner,
  probePlan,
  readyProbe,
  type ProbeRuntime,
} from "./eval-probe-place.js";
import { planExecution } from "./eval-container.js";
import { testProc } from "./eval.test-support.js";
import { evalHost } from "./host/workspace-host.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

const IMAGE: ContainerImageDeclaration = {
  experimental_recipe: () => undefined,
  experimental_egressProbe: () => undefined,
  authEnv: ["KEYED_TOKEN"],
  authCure: "keyed login",
};

const NO_LOGIN: ProbeRuntime = { name: "plain", agentBinary: "plain" };
const WITH_LOGIN: ProbeRuntime = {
  name: "keyed",
  agentBinary: "keyed",
  containerImage: IMAGE,
};

it("probePlan: each harness is planned with its own login facts", () => {
  const plain = probePlan({}, "test", NO_LOGIN).plan;
  const keyed = probePlan({}, "test", WITH_LOGIN).plan;
  // Guards (P1): a harness that declares no login is never checked against another's.
  expect(plain.kind === "host" && plain.scrubbedAuth).toBeUndefined();
  // Guards: foreign work passes — the runtime that declares a login gets its own check.
  expect(keyed.kind === "host" && keyed.scrubbedAuth?.auth).toBe(IMAGE);
});

/** Every file under `dir`, relative to it. */
const filesUnder = (dir: string): readonly string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => relative(dir, join(e.parentPath, e.name)))
        .sort((a, b) => a.localeCompare(b))
    : [];

/** A real HOME holding the default harness's login, and an env holding its keys and another's. */
function machineWithLogins(): { readonly home: string; readonly env: HostEnv } {
  const home = makeTmpDir("probe-real-home");
  // eslint-disable-next-line local/no-harness-names -- the login file a foreign harness's run must never get
  const login = join(home, ".claude", ".credentials.json");
  mkdirSync(dirname(login), { recursive: true });
  writeFileSync(
    login,
    JSON.stringify({
      claudeAiOauth: {
        accessToken: "fake-access",
        expiresAt: Date.now() + 3_600_000,
        scopes: ["user:inference"],
      },
    }),
  );
  const env = {
    HOME: home,
    PATH: process.env.PATH,
    ...Object.fromEntries(CREDENTIAL_VARS.map((k) => [k, `fake-${k}`])),
  };
  return { home, env };
}

/** Login variables of more than one harness, all set on the machine. */
const CREDENTIAL_VARS = [
  // eslint-disable-next-line local/no-harness-names -- a login key a foreign harness's run must never get
  "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "OPENAI_API_KEY",
] as const;

/** What a placed run of `runtime` hands its agent: the HOME files and the login variables. */
async function handedTo(
  runtime: ProbeRuntime,
  machine: { readonly env: HostEnv },
): Promise<{ readonly home: readonly string[]; readonly keys: string[] }> {
  const seen: { home: readonly string[]; keys: string[] }[] = [];
  const runner: AgentRunner = (a) => {
    seen.push({
      home: filesUnder(a.env?.HOME ?? ""),
      keys: CREDENTIAL_VARS.filter((k) => a.env?.[k] !== undefined),
    });
    return Promise.resolve({ code: 0, stdout: "" });
  };
  const plan = probePlan(
    { sandbox: { dangerouslyUnsandboxed: "unit test: a recording runner" } },
    "test",
    runtime,
  );
  const place = await readyProbe(plan, runner, {
    host: undefined,
    budgetMs: 60_000,
    proc: { ...testProc(), env: machine.env },
  });
  await placedRunner(
    place,
    runner,
  )({
    task: "p",
    cwd: makeTmpDir("cwd"),
    model: "sonnet",
    allowedTools: [],
    timeoutMs: 60_000,
  });
  // Guards: the run reached the runner once; one that never did handed
  // nothing, which would pass the checks below while proving nothing.
  expect(seen).toHaveLength(1);
  return seen[0];
}

sharedSuite("a placed run's login", (adapter) => {
  it("is its own harness's, never another's", async () => {
    if (!adapter.harnessTesting) throw new Error("not a live adapter");
    const machine = machineWithLogins();
    try {
      const runtime = adapter.runtime;
      const handed = await handedTo(runtime, machine);
      const keep = new Set<string>(runtime.runEnv?.keep ?? []);
      // Guards (P1): the throwaway HOME holds only the login files this
      // harness declares, never another harness's (a run planned with one
      // runtime was seeded with the default harness's login).
      expect(handed.home).toEqual(
        keptHomePaths(runtime.runEnv?.keepHomeFiles ?? []),
      );
      // Guards (P1): the scrubbed env carries only the login variables this
      // harness declares, never another harness's keys.
      expect(handed.keys).toEqual(CREDENTIAL_VARS.filter((k) => keep.has(k)));
    } finally {
      rmSync(machine.home, { recursive: true, force: true });
    }
  });
});

const NO_MOUNTS = () => ({ mounts: [], dispose: () => undefined });

it("machineFor: testbud's own runner gets the machine's sandbox, one passed in gets none", () => {
  const at = {
    budgetMs: 1,
    probeMounts: NO_MOUNTS,
    host: evalHost,
    proc: testProc(),
  };
  const box = machineFor(spawnAgent, at).sandbox;
  // Guards: an eval's own agent is confined by the port the root wired.
  expect(box.kind === "port" && box.port.facts().platform).toBe(
    process.platform,
  );
  // Guards: an agent testbud does not start is never reported as confined.
  expect(machineFor(() => Promise.reject(new Error()), at).sandbox).toEqual({
    kind: "passed-in",
  });
  // Guards: a root that wired no port is routed as a machine without a sandbox.
  expect(machineFor(spawnAgent, { ...at, host: undefined }).sandbox).toEqual({
    kind: "unwired",
  });
  // Guards: a login file nobody has reads as absent, not as a throw.
  expect(
    machineFor(spawnAgent, at).readHomeFile("no-such-login.json"),
  ).toBeUndefined();
});

it("attemptRunner: a container attempt is run by the container host, never by the host's runner", async () => {
  const asked: ContainerRunArgs[] = [];
  const out = { code: 0, stdout: "in the image" };
  const plan = planExecution({ kind: "docker" }, WITH_LOGIN, {
    host: {
      ...evalHost,
      container: {
        preflight: () => Promise.resolve({ kind: "ready" }),
        run: (a) => {
          asked.push(a);
          return Promise.resolve({ kind: "ran", out });
        },
      },
    },
  });
  if (plan.kind !== "container") throw new Error("planned on the host");
  const recipe = { base: "b", npmPackages: [], binary: "keyed" };
  const run = attemptRunner(
    { kind: "container", plan, recipe },
    () => Promise.reject(new Error("the host's runner")),
    undefined,
  );
  await expect(
    run({ task: "p", cwd: "/w", model: "m", allowedTools: [], timeoutMs: 1 }),
  ).resolves.toMatchObject(out);
  // Guards: the agent starts in the image it was asked for, once.
  expect(asked.map((a) => a.recipe)).toEqual([recipe]);
});
