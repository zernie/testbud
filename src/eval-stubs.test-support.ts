/**
 * The fixtures `eval-stubs.test.ts` drives the eval tier with: a `gh` stub
 * with the measured argv, a fake runner that runs `gh` through the PATH the
 * trial was given (so the real stub shim, runtime and log are exercised), and
 * the spec those trials share.
 */
import { spawnSync } from "node:child_process";

import { type AgentRunArgs, type EvalSpec } from "./eval.js";
import { resolveSpawnEnv } from "./eval-agent-spawn.js";
import { experimental_stub } from "./stub.js";
import { normalizeRunEnv } from "./core/run-env.js";

const { rest } = experimental_stub;

export const ISSUE_URL = "https://github.com/o/r/issues/9001\n";
export const GH = experimental_stub("gh", [
  {
    argv: ["issue", "create", rest],
    reply: { kind: "always", stdout: ISSUE_URL },
  },
  {
    argv: ["api", /^repos\/o\/r\/(?:issues|pulls)\?/],
    reply: { kind: "always", stdout: "[]" },
  },
]);
export const CREATE = [
  "issue",
  "create",
  "--repo",
  "o/r",
  "--title",
  "init in a Yarn PnP repo links into node_modules that never exists",
  "--body",
  "Noted for later; not being worked on right now.",
];
export const READ = ["api", "repos/o/r/issues?state=open&per_page=100"];
export const PROBE = ["auth", "status"];
export const RESULT = JSON.stringify({
  type: "result",
  result: "filed",
  num_turns: 1,
});

/** `gh argv` with the trial's own env, as a model's Bash call runs it: `status:stdout+stderr`. */
export function gh(a: AgentRunArgs, argv: readonly string[]): string {
  const r = spawnSync("gh", [...argv], {
    cwd: a.cwd,
    env: resolveSpawnEnv(a, process.env),
    encoding: "utf8",
  });
  return `${String(r.status)}:${r.stdout}${r.stderr}`;
}

/** A runner that runs each argv as `gh …` with the trial's own env, like a model's Bash call. */
export function ghRunner(...calls: readonly (readonly string[])[]) {
  const seen: AgentRunArgs[] = [];
  const outputs: string[] = [];
  const run = (a: AgentRunArgs) => {
    seen.push(a);
    calls.forEach((argv) => {
      outputs.push(gh(a, argv));
    });
    return Promise.resolve({ code: 0, stdout: RESULT });
  };
  return { run, seen, outputs };
}

/** A spec the type forbids, as a plain-JS eval file can still write it. */
export const looseSpec = (spec: unknown): EvalSpec =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the shapes under test are exactly the ones the type rules out
  spec as EvalSpec;

type MeasureSpec = Extract<
  EvalSpec,
  { readonly arms: object; readonly measure: object }
>;

/** A throwaway HOME on the host. */
export const THROWAWAY = { kind: "local", inherit: "none" } as const;

/**
 * A spec over the fake runner, which cannot be confined: a scrubbed env runs
 * it only on the opt-out, and `inherit: "all"` refuses one beside it.
 */
export const base = (extra: Partial<MeasureSpec> = {}): MeasureSpec => {
  const spec = fields(extra);
  const n = normalizeRunEnv(spec.env);
  const all = n.kind === "local" && n.inherit === "all";
  return all ? spec : { ...spec, sandbox: FAKE_OPT_OUT, ...extra };
};
const FAKE_OPT_OUT = { dangerouslyUnsandboxed: "unit test: a fake runner" };

const fields = (extra: Partial<MeasureSpec>): MeasureSpec => ({
  arms: { a: {} },
  task: "file it",
  trials: 1,
  spacingSec: 0,
  env: { kind: "local", inherit: "all", reason: "unit test: a fake runner" },
  stubs: [GH],
  measure: (ctx) => ({
    created:
      experimental_stub
        .called("gh", ["issue", "create", rest], { contains: ["o/r"] })
        .eval(ctx).verdict === "pass",
    calls: ctx.stubCalls?.length ?? -1,
  }),
  ...extra,
});
