/**
 * Test support for the six-concept eval engine: a finished `Run`, a `RunPort`
 * that hands out scripted runs, usage that was or was not reported, and an
 * `InputReader` over a fixed plugin. No harness, no model, no disk.
 */
import { seal } from "../future.js";
import type { RunUsage } from "../eval-driver.js";
import { reported, unreported } from "../reported.js";
import type { RunCall, RunPort } from "./execute.js";
import { agentText, type Run, type RunRequest } from "./run.js";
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

/** How a test calls a run port: no budget cap, and a signal nothing fires. */
export const uncancelled = (): RunCall => ({
  limits: {},
  signal: new AbortController().signal,
});

/** A port that answers each request with `answer(request)`; it records what it ran. */
export function fakePort(
  answer: (request: RunRequest) => Run,
): RunPort & { readonly ran: RunRequest[] } {
  const ran: RunRequest[] = [];
  return {
    harness: "fake",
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
    skillIds: () => skills.map((n) => `plug:${n}`),
  });
