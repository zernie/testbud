/**
 * testbud — a thin LLM-as-judge for the eval tier.
 *
 * Some outcomes aren't a regex: "is this commit message clear?", "did the SKILL
 * produce a sensible plan?". `judge` grades an output against a rubric with a
 * model and returns a numeric score + pass/fail. It is synchronous (it shells
 * out via the `claude` CLI, no extra deps), so it fits a scorer or a legacy
 * `measure`:
 *
 *   score: (run) => paid_judge({ output: run.output, rubric:
 *     "1 if the plan lists concrete, ordered steps; else 0." }).pass
 *
 * A judge that gives NO verdict (it could not start, timed out, exited
 * non-zero, reported an API error, or replied without a score in 0..1) is not
 * a 0 and not a fail: `judge` throws {@link CannotTellError}, whose `why` names
 * the cause. Every runner counts that run as lost, never as a failing sample.
 *
 * This is deliberately minimal — for datasets, tracing, and dashboards use a
 * dedicated eval platform (Braintrust, DeepEval). testbud owns the harness A/B,
 * not the judging platform. Needs the `claude` CLI + model auth.
 */
import { seal } from "./core/future.js";
import type { JudgeResult } from "./core/judge-result.js";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { CannotTellError } from "./core/cannot-tell-error.js";
import { refuseUnderForeignRunner } from "./core/foreign-runner.js";
import { refuseOutsideRunner } from "./core/eval-load-phase.js";

export type { JudgeResult } from "./core/judge-result.js";

/**
 * What `paid_judge` grades: the text, the rubric, and the pass threshold.
 *
 * @public
 */
export interface JudgeOptions {
  /** The text to grade. */
  readonly output: string;
  /** The grading rubric — describe what earns a high vs low score. */
  readonly rubric: string;
  /** Model alias. Default "haiku" (cheap; judging is a simple call). */
  readonly model?: string;
  /** pass = score ≥ threshold. Default 0.5. */
  readonly threshold?: number;
  /** Per-call timeout ms. Default 60000. */
  readonly timeoutMs?: number;
}

/** What one judge call came to: a verdict, or why there is none. */
export type JudgeReading =
  | { readonly kind: "verdict"; readonly result: JudgeResult }
  | { readonly kind: "no-verdict"; readonly why: string };

/** The one process call `judge` makes; injectable so the mapping is unit-tested. */
export type JudgeSpawn = (
  args: readonly string[],
  timeoutMs: number,
) => Readonly<SpawnSyncReturns<string>>;

/** A `why` is one line, short enough for a report row. */
const WHY_CAP = 200;

const oneLine = (s: string): string => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > WHY_CAP ? `${flat.slice(0, WHY_CAP)}…` : flat;
};

const noVerdict = (why: string): JudgeReading => ({ kind: "no-verdict", why });

/** Extract the first JSON object from a string (models often wrap it in prose). */
function firstJsonObject(s: string): Readonly<Record<string, unknown>> | null {
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const v: unknown = JSON.parse(s.slice(start, end + 1));
    return typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The prompt that asks the model for `{score, reason}` and nothing else. */
const promptOf = (opts: JudgeOptions): string =>
  "You are a strict grader. Score the OUTPUT against the RUBRIC. " +
  'Respond with ONLY a JSON object: {"score": <number 0..1>, "reason": "<one line>"}.\n\n' +
  `RUBRIC:\n${opts.rubric}\n\nOUTPUT:\n${opts.output}`;

/* v8 ignore start -- the real process call; judgeWith holds the logic */
/**
 * Grade `output` against `rubric` with a model. Synchronous (for a scorer or
 * `measure`). Throws {@link CannotTellError} when the judge gives no verdict,
 * so the run is lost rather than scored 0.
 *
 * @public
 */
export function judge(opts: JudgeOptions): JudgeResult {
  // BEFORE the call: a refusal is the caller's mistake, never "no verdict".
  // The spawn sits in this function so the guard is visibly beside it.
  refuseUnderForeignRunner("grading with `claude`");
  refuseOutsideRunner("grading with `claude`");
  return judgeWith(
    (args, timeoutMs) =>
      spawnSync("claude", [...args], { encoding: "utf-8", timeout: timeoutMs }),
    opts,
  );
}
/* v8 ignore stop */

/**
 * {@link judge} over an injected process call: a verdict, or a
 * {@link CannotTellError} naming why there is none.
 */
export function judgeWith(spawn: JudgeSpawn, opts: JudgeOptions): JudgeResult {
  const timeoutMs = opts.timeoutMs ?? 60000;
  const args = [
    "-p",
    promptOf(opts),
    "--model",
    opts.model ?? "haiku",
    "--output-format",
    "json",
  ];
  const reading = readCall(() => spawn(args, timeoutMs), {
    threshold: opts.threshold ?? 0.5,
    timeoutMs,
  });
  if (reading.kind === "verdict") return reading.result;
  throw new CannotTellError([
    {
      verdict: "unknown",
      message: `the judge gave no verdict: ${reading.why}`,
      harness: "judge",
      why: reading.why,
    },
  ]);
}

interface ReadAt {
  readonly threshold: number;
  readonly timeoutMs: number;
}

/** Run the call and read what it came to. Pure over the injected call. */
function readCall(
  call: () => Readonly<SpawnSyncReturns<string>>,
  at: ReadAt,
): JudgeReading {
  try {
    return readFinished(call(), at);
  } catch (e) {
    return noVerdict(`the judge could not be started: ${oneLine(String(e))}`);
  }
}

/** What a finished call came to: its error, its exit, then its reply. */
function readFinished(
  res: Readonly<SpawnSyncReturns<string>>,
  at: ReadAt,
): JudgeReading {
  if (res.error !== undefined)
    return noVerdict(spawnErrorWhy(res.error, at.timeoutMs));
  if (res.status !== 0) return noVerdict(exitWhy(res));
  return readJudgeReply(res.stdout, at.threshold);
}

/**
 * Why a call that set `error` gave no verdict, named by the error code only:
 * the code says whether the process ran at all, so no bucket is guessed.
 */
function spawnErrorWhy(
  err: Readonly<NodeJS.ErrnoException>,
  timeoutMs: number,
): string {
  switch (err.code) {
    case "ETIMEDOUT":
      return `the judge timed out after ${String(timeoutMs)} ms`;
    case "ENOENT":
      return "the `claude` CLI was not found (ENOENT)";
    case "E2BIG":
      return "the output to grade is too large to pass to the judge as an argument (E2BIG)";
    case "ENOBUFS":
      return "the judge's reply overflowed the output buffer (ENOBUFS)";
    default:
      return `the judge call failed: ${oneLine(err.message)}`;
  }
}

/** Why a call that exited non-zero gave no verdict: the exit, then its first words. */
function exitWhy(res: Readonly<SpawnSyncReturns<string>>): string {
  const how =
    res.status === null
      ? `was killed by ${String(res.signal)}`
      : `exited with code ${String(res.status)}`;
  const detail = wrapperError(res.stdout) ?? oneLine(res.stderr);
  return detail === "" ? `the judge ${how}` : `the judge ${how}: ${detail}`;
}

/** The `result` text of a `claude --output-format json` wrapper marked `is_error`. */
function wrapperError(stdout: string): string | undefined {
  const w = firstJsonObject(stdout);
  if (w?.is_error !== true) return undefined;
  return oneLine(typeof w.result === "string" ? w.result : "an error");
}

/**
 * Read a verdict out of the grader's stdout — pure, so the reading is testable
 * without a model. Handles `claude --output-format json` (text wrapped in a
 * `result` field, or `is_error` on an API error), bare/prose-wrapped JSON,
 * and the pass threshold. A reply without a numeric score, or with one
 * outside 0..1 (a judge answering on a 0-100 scale), is no verdict: never a
 * 0, and never clamped into a top grade.
 */
export function readJudgeReply(stdout: string, threshold = 0.5): JudgeReading {
  if (stdout.trim() === "") return noVerdict("the judge returned no output");
  const failed = wrapperError(stdout);
  if (failed !== undefined)
    return noVerdict(`the judge reported an error: ${failed}`);
  // claude --output-format json wraps the model text in a `result` field.
  const wrapper = firstJsonObject(stdout);
  return readVerdict(
    typeof wrapper?.result === "string" ? wrapper.result : stdout,
    threshold,
  );
}

/** The `{score, reason}` in the model's text, or no verdict without a score in 0..1. */
function readVerdict(text: string, threshold: number): JudgeReading {
  const verdict = firstJsonObject(text);
  const score = verdict?.score;
  if (typeof score !== "number" || !Number.isFinite(score))
    return noVerdict(
      `the judge's reply has no numeric score: ${oneLine(text)}`,
    );
  if (score < 0 || score > 1)
    return noVerdict(
      `the judge's score ${String(score)} is outside 0..1, so it cannot be read as a grade: ${oneLine(text)}`,
    );
  return {
    kind: "verdict",
    result: seal<JudgeResult>({
      score,
      pass: score >= threshold,
      reason: typeof verdict?.reason === "string" ? verdict.reason : "",
    }),
  };
}
