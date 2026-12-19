/**
 * A START FAILURE: a runner's throw that says why the run never reached the
 * model, as a cause the eval acts on. A runner throws when it refuses or
 * fails to start a run (a binary that would not spawn, a rejected effort, a
 * login the harness refused), so the older `runEval` loop stops at once and
 * a caller of the runner sees an `Error` with the same message as before.
 * The six-concept eval's run port reads the cause off the throw and loses
 * the run with it, so a cause every run shares stops the eval instead of
 * failing every trial the same way.
 *
 * A runner that RETURNS rather than throws says the same through
 * `RunOut.experimental_notStarted` and its driver's `experimental_runLoss`;
 * this class grants a built-in runner nothing those two do not.
 */
import type { RunLoss } from "./eval-kit/samples.js";

/** The causes a runner's throw can name. */
export type StartLoss = Extract<
  RunLoss,
  { readonly kind: "not-started" | "setup-failed" }
>;

/** A runner's throw that names why the run never reached the model. */
export class StartFailure extends Error {
  /** What kept the run from the model. */
  readonly loss: StartLoss;
  constructor(why: string, loss: StartLoss) {
    super(why);
    this.name = "StartFailure";
    this.loss = loss;
  }
}

/** The cause a runner's throw names, or undefined for any other throw. */
export const startLossOf = (e: unknown): StartLoss | undefined =>
  e instanceof StartFailure ? e.loss : undefined;

/**
 * The error a runner throws when it refuses a run for a reason every run
 * shares (a setting this harness cannot honour, a login it lacks): the eval
 * stops and names `why` instead of failing every trial the same way.
 *
 * @experimental
 * @beta
 */
// eslint-disable-next-line functional/prefer-immutable-types -- a runner throws it, and only an Error is thrown (`only-throw-error` refuses a Readonly one).
export function experimental_setupFailure(why: string): Error {
  return new StartFailure(why, { kind: "setup-failed" });
}
