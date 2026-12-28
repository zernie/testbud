/**
 * Test support for the six-concept eval engine: a finished `Run`, a `RunPort`
 * that hands out scripted runs, usage that was or was not reported, and an
 * `InputReader` over a fixed plugin. No harness, no model, no disk.
 */
import { seal } from "../future.js";
import type { RunUsage } from "../eval-driver.js";
import type { TestableAdapter } from "../harness-test-spec.js";
import {
  harnessOf,
  type Harness,
  type OfferedModes,
  type SharedHarnessOptions,
} from "../harness-value.js";
import { reported, unreported } from "../reported.js";
import type { RunDefaults } from "../live-driver.js";
import type { RunCall, RunPort } from "./execute.js";
import { loadedSkills } from "./loaded-skills.js";
import type { PlanTarget } from "./plan-target.js";
import type { PlannedRequest } from "./planned-request.js";
import { agentText, type Run } from "./run.js";
import type { InputReader } from "./samples.js";

/** Usage a harness reported in full. */
export const paidUsage = (costUsd: number, durationMs = 10): RunUsage => ({
  costUsd: reported(costUsd),
  tokens: reported({ input: 100, output: 20 }),
  cacheTokens: reported({ creation: 0, read: 0 }),
  durationMs,
});

/** Usage a harness wrote nothing about. */
export const silentUsage = (durationMs = 10): RunUsage => ({
  costUsd: unreported("fake", "the fake wrote no result event"),
  tokens: unreported("fake", "the fake wrote no result event"),
  cacheTokens: unreported("fake", "the fake wrote no result event"),
  durationMs,
});

/** A finished run with `output` as the agent's reply. */
export function fakeRun(
  output: string,
  usage: RunUsage = paidUsage(0.01),
): Run {
  return seal({
    toolCalls: { observable: true, items: [] },
    output: agentText(output),
    replies: { observable: true, items: [output] },
    turns: reported(1),
    skills: { observable: true, fired: [] },
    cwd: "/fake",
    usage,
    experimental_stubCalls: {
      observable: false,
      harness: "fake",
      why: "the fake stubs no command",
    },
    experimental_subagents: {
      observable: false,
      harness: "fake",
      why: "the fake starts no subagent",
    },
    experimental_changes: () =>
      Promise.resolve({
        observable: false,
        harness: "fake",
        why: "the fake has no workspace",
      }),
    file: () => Promise.resolve({ state: "absent" }),
    sh: () =>
      Promise.resolve({ state: "not-started", why: "the fake has no shell" }),
  });
}

/** A harness that takes a request's `tools`, and spells a built-in tool's name with a capital. */
export const TAKES_TOOLS = {
  kind: "passed",
  builtIn: {
    name: /^[A-Z][A-Za-z]*$/,
    why: "tools lists bare tool names",
    reportedAs: { Alias: "Renamed" },
  },
} as const satisfies RunDefaults["tools"];

/** A harness that starts in `ask`, and reports its mode `same` as `ask`. */
export const FAKE_MODES = {
  kind: "passed",
  default: "ask",
  reportedAs: { ask: "ask", same: "ask", look: "look" },
  settingsKey: ["rights", "mode"],
} as const satisfies RunDefaults["permissionMode"];

/** A harness that takes every field of a request, and names no model or tools of its own. */
export const TAKES_ALL: RunDefaults = {
  model: { kind: "passed", model: "fake-model" },
  effort: { kind: "passed" },
  plugin: { kind: "passed" },
  tools: TAKES_TOOLS,
  allowedTools: { kind: "passed", tools: ["FakeTool"] },
  permissionMode: FAKE_MODES,
  settings: { kind: "passed" },
  timeoutMs: 1000,
  experimental_interceptTools: {
    kind: "settings-hook",
    event: "Before",
    hooksOn: {},
  },
  experimental_stubs: { kind: "path-stubs" },
  experimental_workspace: { kind: "in-cwd", laidPaths: [] },
};

type FakeOptions = Pick<
  SharedHarnessOptions,
  "tools" | "allowedTools" | "permissionMode" | "settings"
>;

/** What makes a harness value of an invented CLI called `name`, with every option an eval hands to a run; its modes are `modes`. */
export const harnessNamed = (
  name: string,
  modes: OfferedModes = FAKE_MODES,
): ((options?: FakeOptions) => Harness) =>
  harnessOf<FakeOptions>(
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a harness value reads its adapter's name and nothing else
    { name } as TestableAdapter,
    {
      options: {
        tools: TAKES_TOOLS.builtIn,
        allowedTools: true,
        permissionMode: modes,
        settings: true,
      },
    },
  );

/** A harness value of the harness {@link onFake} plans for. */
export const fakeHarness = harnessNamed("fake");

/** A plan's target on such a harness, with `patch` over it. */
export const onFake = (patch: Partial<PlanTarget> = {}): PlanTarget => ({
  harness: "fake",
  defaults: TAKES_ALL,
  installsStubs: true,
  hookSwitches: () => [],
  ...patch,
});

/** How a test calls a run port: no budget cap, and a signal nothing fires. */
export const uncancelled = (): RunCall => ({
  limits: {},
  signal: new AbortController().signal,
});

/** A port that answers each request with `answer(request)`; it records what it ran. */
export function fakePort(
  answer: (request: PlannedRequest) => Run,
): RunPort & { readonly ran: PlannedRequest[] } {
  const ran: PlannedRequest[] = [];
  return {
    harness: "fake",
    defaults: TAKES_ALL,
    installsStubs: true,
    hookSwitches: () => [],
    ran,
    async run(request, use) {
      ran.push(request);
      return use(answer(request));
    },
  };
}

/** Call `f` with arguments its type refuses, as a JavaScript caller can. */
export function callUntyped(f: unknown, ...args: readonly unknown[]): unknown {
  if (typeof f !== "function") throw new TypeError("not a function");
  const r: unknown = Reflect.apply(f, undefined, args);
  return r;
}

/** A reader over one plugin, `plug`, with the skills `skills`. */
export const fakeIo = (skills: readonly string[] = ["greet"]): InputReader =>
  seal({
    skillNames: () => skills,
    pluginName: () => "plug",
    read: (path) => `contents of ${path}`,
    instructionFile: "RULES.md",
    skills: () =>
      loadedSkills(
        skills.map((name) => ({
          name,
          plugin: "plug",
          firesAs: `plug:${name}`,
          from: "plug",
        })),
        "fake",
      ),
  });
