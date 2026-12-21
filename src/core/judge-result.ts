/**
 * The judge's verdict, as a sealed output: only `paid_judge` builds one, and
 * a unit test of code that reads one builds it with `fakeJudgeResult`.
 *
 * Pure.
 */
import { seal } from "./future.js";

/**
 * What a judge grades: the text, the rubric, and the pass threshold.
 *
 * @public
 */
export interface JudgeOptions {
  /** The text to grade. */
  readonly output: string;
  /** The grading rubric — describe what earns a high vs low score. */
  readonly rubric: string;
  /**
   * Model alias. `paid_judge` defaults to "haiku"; a judge inside an eval
   * (`ctx.judge`) defaults to the model the eval's harness runs.
   */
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

/**
 * The verdict `paid_judge` returns: a score in [0, 1], whether it cleared the
 * threshold, and the model's one-line reason. Only ever a real verdict: a
 * judge that gave none throws `CannotTellError` instead. Fields may be added
 * in a minor release.
 *
 * @public
 */
export interface JudgeResult {
  readonly "~unconstructible": never;
  /** Score in [0, 1]; a reply outside it is no verdict. */
  readonly score: number;
  /** score ≥ threshold (default 0.5). */
  readonly pass: boolean;
  /** The model's one-line rationale. */
  readonly reason: string;
}

/**
 * What {@link fakeJudgeResult} takes: the score and whether it passed, and
 * the reason when the test is about it.
 *
 * @public
 */
export interface FakeJudgeInput {
  /** Score in [0, 1]. */
  readonly score: number;
  /** Whether the score cleared the threshold. */
  readonly pass: boolean;
  /** The model's rationale. Default `""`. */
  readonly reason?: string;
}

/**
 * A verdict, for a unit test of code that reads one.
 *
 * @param input - the score, the pass, and the reason if the test needs it
 *
 * @public
 */
export const fakeJudgeResult = (input: FakeJudgeInput): JudgeResult =>
  seal<JudgeResult>({ reason: "", ...input });
