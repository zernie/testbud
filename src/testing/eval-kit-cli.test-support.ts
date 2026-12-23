/**
 * `testbud eval` on an eval file in the six-concept form (cases, trials, task,
 * score, report, assert), with the harness's binary replaced by a fake on
 * PATH: no model, no key. Each adapter's test hands in its own fake, the
 * output its real binary prints, and these cases check that the exit code is
 * the gate's verdict. The CLI is the built one (`dist/`), as a user runs it.
 */
import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

import type { HarnessAdapter } from "../core/adapter.js";
import { makeTmpDir } from "../core/tmp-root.js";
import { INCOMPLETE_EXIT_CODE } from "../eval-outcome.js";

const DIST = resolve("dist");

/** How one harness is faked for `testbud eval`. */
export interface KitCliFake {
  readonly adapter: HarnessAdapter;
  /**
   * The fake binary's JavaScript: it answers `--version` and prints, as the
   * real binary would, an agent turn whose reply is `process.env.FAKE_REPLY`;
   * with `process.env.FAKE_ERROR` set, a turn the API refused with a rate
   * limit, as the real binary prints one. With `process.env.FAKE_MODE` set,
   * as the real binary prints each: `limit` and `limit-curly` a usage or rate
   * limit the harness gave up on (the second with a U+2019 apostrophe where
   * the harness's wording has one), `blip` a refused connection, `sigkill` a
   * run killed before its first event (the fake kills itself), and
   * `telemetry` a clean turn beside whatever limit telemetry the harness
   * prints on every run.
   */
  readonly script: string;
  /** How a run of this harness is lost to a setup every run meets. */
  readonly setupLoss: CliRun;
  /**
   * Whether the harness's output names the model that answered a run. When it
   * does, the fake's `FAKE_MODE=switch` answers the first run with one model
   * and every later run with another, as a usage cap switching models does;
   * when it does not, `switch` is a clean run.
   */
  readonly servedModel: "printed" | "not-printed";
  /** What else the run's environment must hold for this harness. */
  readonly env: Readonly<Record<string, string>>;
}

/** An eval file: one case, two trials, scored by `score`. */
const kitEval = (score: string): string =>
  `import { defineEval } from "${DIST}/entries/eval.js";\n` +
  `import { stat } from "${DIST}/core/eval-kit/stat-build.js";\n` +
  `const rate = stat({ id: "t:rate" }, (xs) => xs.filter((x) => x.value === 1).length / xs.length);\n` +
  `export default defineEval({\n` +
  `  cases: () => [{ n: 0 }],\n` +
  `  trials: 2,\n` +
  `  env: { kind: "local", inherit: "all", reason: "test: a fake agent on PATH" },\n` +
  `  task: () => ({ prompt: "say yes" }),\n` +
  `  score: ${score},\n` +
  `  report: (s, i) => ({ rate: rate(s, i) }),\n` +
  `  assert: (r) => r.rate.atLeast(0.9),\n` +
  `});\n`;

/** Two arms the fake answers alike, so every case scores the same. */
const TIED_AB =
  `import { abTest, defineEval } from "${DIST}/entries/eval.js";\n` +
  `const ab = abTest({\n` +
  `  arms: { without: {}, with: {} },\n` +
  `  baseline: "without",\n` +
  `  treatment: "with",\n` +
  `  cases: () => [{ n: 0 }],\n` +
  `  task: () => ({ prompt: "say yes" }),\n` +
  `  score: (run) => ({ said: run.output.includes("yes") }),\n` +
  `  better: { said: "higher" },\n` +
  `});\n` +
  `export default defineEval({\n` +
  `  ...ab,\n` +
  `  trials: 2,\n` +
  `  env: { kind: "local", inherit: "all", reason: "test: a fake agent on PATH" },\n` +
  `  assert: (r) => r.deltas.said.equals("better", (v) => v.verdict),\n` +
  `});\n`;

const SAID_YES = `(run) => (run.output.includes("yes") ? 1 : 0)`;
/** Reads a run with no "yes" as a pass, the way a should-not gate reads "did not fire". */
const SAID_NO_YES = `(run) => (run.output.includes("yes") ? 0 : 1)`;
const CANNOT_TELL = `(_run, ctx) => ctx.cannotTell("no field")`;

/** Each agent run (not a `--version` probe) appends a line to `FAKE_COUNT`. */
const COUNT =
  `if (process.env.FAKE_COUNT && !process.argv.includes("--version")) ` +
  `require("node:fs").appendFileSync(process.env.FAKE_COUNT, "run\\n");\n`;

/** A dir holding the fake binary, named as the adapter names its binary. */
function fakeBin(fake: KitCliFake): string {
  const name = fake.adapter.runtime?.agentBinary;
  if (name === undefined)
    throw new Error(`${fake.adapter.name} runs no agent binary to fake`);
  const bin = makeTmpDir("kit-fake-agent");
  writeFileSync(
    join(bin, name),
    `#!${process.execPath}\n${COUNT}${fake.script}`,
    {
      mode: 0o755,
    },
  );
  return bin;
}

/** Every `*.lock.json` under `dir`, at any depth. */
export const locksIn = (dir: string): readonly string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".lock.json"),
  );

/** How a test runs `testbud eval` past the eval file itself. */
export interface CliRun {
  readonly env?: Readonly<Record<string, string>>;
  readonly args?: readonly string[];
  /** Files laid beside the eval file, by path relative to it. */
  readonly files?: Readonly<Record<string, string>>;
}

/** `testbud eval` on an eval file holding `source`, the binary faked by `fake`. */
export function runEvalFile(
  fake: KitCliFake,
  source: string,
  over: CliRun = {},
) {
  const dir = makeTmpDir("kit-cli");
  const file = join(dir, "kit.eval.mjs");
  writeFileSync(file, source);
  Object.entries(over.files ?? {}).forEach(([path, text]) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  });
  const r = spawnSync(
    "node",
    [
      join(DIST, "cli.js"),
      "eval",
      `--harness=${fake.adapter.name}`,
      file,
      ...(over.args ?? []),
    ],
    {
      encoding: "utf8",
      cwd: dir,
      env: {
        ...process.env,
        ...fake.env,
        PATH: `${fakeBin(fake)}${delimiter}${process.env.PATH ?? ""}`,
        ...over.env,
      },
    },
  );
  return { status: r.status, out: `${r.stdout}${r.stderr}`, dir };
}

/** An eval file: two cases, three trials each, every run scored by `score`. */
const wideEval = (score: string): string =>
  kitEval(score)
    .replace("cases: () => [{ n: 0 }]", "cases: () => [{ n: 0 }, { n: 1 }]")
    .replace("trials: 2", "trials: 3");

/** The agent runs a `testbud eval` call started, counted by the fake. */
function runsCounted(
  fake: KitCliFake,
  mode: string,
  over: CliRun = {},
): ReturnType<typeof runEvalFile> & { readonly runs: number } {
  const count = join(makeTmpDir("kit-count"), "runs");
  const r = runEvalFile(fake, wideEval(SAID_YES), {
    ...over,
    env: { FAKE_REPLY: "yes", FAKE_MODE: mode, FAKE_COUNT: count, ...over.env },
  });
  const runs = existsSync(count)
    ? readFileSync(count, "utf8").split("\n").filter(Boolean).length
    : 0;
  return { ...r, runs };
}

const runCli = (
  fake: KitCliFake,
  scored: { readonly score: string; readonly reply: string },
  over: CliRun = {},
) =>
  runEvalFile(fake, kitEval(scored.score), {
    ...over,
    env: { FAKE_REPLY: scored.reply, ...over.env },
  });

/** The DIST path an eval file imports testbud from. */
export const DIST_DIR = DIST;

/** The cases, registered for `fake`'s harness. */
export function kitCliCases(fake: KitCliFake): void {
  it("a claim that holds exits 0", () => {
    const r = runCli(fake, { score: SAID_YES, reply: "yes" });
    // Guards: the new form runs through `testbud eval`, and a TRUE claim passes.
    expect(r.status, r.out).toBe(0);
    // Guards: each judged claim is a check, so the summary counts a pass, never
    // the "0 checks" line of a file that verified nothing.
    expect(r.out).not.toMatch(/\b0 checks\b/i);
    expect(r.out).toMatch(/^1 passed\.$/m);
  });

  it("a claim that does not hold exits non-zero", () => {
    const r = runCli(fake, { score: SAID_YES, reply: "no" });
    // Guards (P0): a FALSE claim never exits 0.
    expect(r.status, r.out).not.toBe(0);
    expect(r.status, r.out).not.toBeNull();
    // Guards: it fails on the claim, not because the runs were lost; a refused
    // or crashed run also exits non-zero and would pass this test by accident.
    expect(r.out).not.toMatch(/incomplete/);
    // Guards (#1388): the number the claim was about is printed.
    expect(r.out).toMatch(/rate 0$/m);
  });

  it("a run the harness says errored never passes, and --update records nothing", () => {
    const errored = { env: { FAKE_ERROR: "1" } };
    const r = runCli(fake, { score: SAID_NO_YES, reply: "yes" }, errored);
    // Guards (P0): a rate-limited turn is not "did not say yes": it is lost, so
    // the eval is incomplete, never a pass a should-not gate reads as evidence.
    expect(r.status, r.out).toBe(INCOMPLETE_EXIT_CODE);
    expect(r.out).toMatch(/incomplete/);
    const u = runCli(
      fake,
      { score: SAID_NO_YES, reply: "yes" },
      {
        ...errored,
        args: ["--update"],
      },
    );
    // Guards (P0): a run with no evidence is never recorded for --check to replay.
    expect(u.status, u.out).toBe(INCOMPLETE_EXIT_CODE);
    expect(locksIn(u.dir)).toEqual([]);
  });

  it("runs that left no evidence never pass", () => {
    const r = runCli(fake, { score: CANNOT_TELL, reply: "yes" });
    // Guards (P0): unknown evidence is a failed run, not a pass.
    expect(r.status, r.out).not.toBe(0);
    expect(r.status, r.out).not.toBeNull();
  });
}

/** The cases of what a run that judged no claim prints, for `fake`'s harness. */
export function kitCliUnjudgedCases(fake: KitCliFake): void {
  it("an eval with no assert is measured: its number, not 0 checks and not a pass", () => {
    const source = kitEval(SAID_YES).replace(/ {2}assert: .*\n/, "");
    const r = runEvalFile(fake, source, { env: { FAKE_REPLY: "yes" } });
    expect(r.status, r.out).toBe(0);
    // Guards (#1388, #422): what it measured is on screen, and the summary
    // says nothing gated it.
    expect(r.out).toMatch(/rate 1$/m);
    expect(r.out).toMatch(/^0 passed, 1 measured but not gated\.$/m);
    expect(r.out).not.toMatch(/0 checks/i);
  });

  it("an A/B with no signal is inconclusive: no lost run, no failed claim", () => {
    const r = runEvalFile(fake, TIED_AB, { env: { FAKE_REPLY: "yes" } });
    expect(r.status, r.out).toBe(INCOMPLETE_EXIT_CODE);
    // Guards (#1389): every run is there, so nothing says a run was lost or
    // that the evidence is missing, and no claim is called false.
    expect(r.out).toMatch(/inconclusive/);
    expect(r.out).not.toMatch(/incomplete|were lost|is missing/);
    expect(r.out).toMatch(/^0 passed, 1 inconclusive\.$/m);
    // Guards (#1388): both arms' scores are on screen.
    expect(r.out).toMatch(/said 2\/2/);
  });
}

/** The cases where a lost run says whether later runs start, for `fake`'s harness. */
export function kitCliStopCases(fake: KitCliFake): void {
  it.each(["limit", "limit-curly"])(
    "a rate limit (%s) stops the eval after one run: incomplete, named, no lock",
    (mode) => {
      const r = runsCounted(fake, mode);
      // Guards (P0): every later run would meet the same limit, so none
      // starts; the eval says it is incomplete and names the limit.
      expect(r.runs, r.out).toBe(1);
      expect(r.status, r.out).toBe(INCOMPLETE_EXIT_CODE);
      expect(r.out).toMatch(/rate limit/i);
      const u = runsCounted(fake, mode, { args: ["--update"] });
      // Guards (P0): a stopped eval records nothing for --check to replay.
      expect(u.status, u.out).toBe(INCOMPLETE_EXIT_CODE);
      expect(locksIn(u.dir)).toEqual([]);
    },
  );

  it("a setup every run meets stops the eval at its first run", () => {
    const r = runsCounted(fake, "", fake.setupLoss);
    // Guards (P0): a missing binary or a refused login fails every trial the
    // same way, so at most the first one runs.
    expect(r.runs, r.out).toBeLessThanOrEqual(1);
    expect(r.status, r.out).toBe(INCOMPLETE_EXIT_CODE);
    expect(r.out).toMatch(/not run:/);
  });

  it.each(["sigkill", "blip"])(
    "a run lost to %s stops nothing: every trial still starts",
    (mode) => {
      const r = runsCounted(fake, mode);
      // Guards (P0): a loss that may not repeat never stops the eval.
      expect(r.runs, r.out).toBe(6);
      expect(r.status, r.out).toBe(INCOMPLETE_EXIT_CODE);
      expect(r.out).not.toMatch(/not run:/);
    },
  );

  it("a model that changes after the first run stops the eval, where the harness names it", () => {
    const r = runsCounted(fake, "switch");
    if (fake.servedModel === "not-printed") {
      // Guards (P0): a harness that names no model is never read as substituted.
      expect(r.runs, r.out).toBe(6);
      expect(r.status, r.out).toBe(0);
      return;
    }
    // Guards (P0): the usage-cap case: the second run is lost, no later run
    // starts, and the eval is incomplete.
    expect(r.runs, r.out).toBe(2);
    expect(r.status, r.out).toBe(INCOMPLETE_EXIT_CODE);
    expect(r.out).toMatch(/served model changed/);
    const u = runsCounted(fake, "switch", { args: ["--update"] });
    // Guards (P0): a stopped eval records nothing for --check to replay.
    expect(locksIn(u.dir)).toEqual([]);
  });

  it("a clean run beside the harness's limit telemetry runs every trial and passes", () => {
    const r = runsCounted(fake, "telemetry");
    // Guards (P0): telemetry printed on every run is not a limit.
    expect(r.runs, r.out).toBe(6);
    expect(r.status, r.out).toBe(0);
  });
}
