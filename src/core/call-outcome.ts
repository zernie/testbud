/**
 * What became of a tool call the agent made: it ran, it came back as an error,
 * the harness refused it, or the harness did not say.
 *
 * WHY A UNION AND NOT `isError`: one `true` stood for "it ran and failed" and
 * for "a hook refused it", so a test of a guard passed on a command that broke
 * by itself. An adapter that cannot tell writes `unknown` with the reason, and
 * every reader decides what that means for it.
 *
 * WHAT KEEPS IT ADDITIVE: a new state is only ever carved out of `unknown`,
 * never out of `failed` or `denied`, so a test that asserts one of those keeps
 * its meaning across a minor release.
 *
 * Pure.
 */

/**
 * What became of a tool call. Narrow on `state`:
 *
 * - `succeeded`: it ran and did not come back as an error.
 * - `failed`: the harness did not refuse it, and it came back as an error. A
 *   sandbox that stops a command from inside is `failed`: the command ran.
 * - `denied`: the harness refused it before it ran (a hook, a rule, no approval).
 * - `unknown`: the harness did not say; `why` names what is missing.
 *
 * New states may be added in a minor release, only for calls that are `unknown`
 * today. The `~future` arm, which no value holds, stands for them: a `switch`
 * without a `default` branch does not compile. Compare `outcome.state`, not the
 * whole object: a state may gain an optional field.
 *
 * @public
 */
export type CallOutcome =
  | { readonly state: "succeeded" }
  | { readonly state: "failed" }
  | { readonly state: "denied" }
  | {
      readonly state: "unknown";
      /** What the harness left out, as a clause a message can end with. */
      readonly why: string;
    }
  | { readonly state: "~future"; readonly "~unconstructible": never };

/** A tool call or skill activation as a reader may get it: a JavaScript trace can lack `outcome`. */
export interface HasOutcome {
  readonly name?: string;
  readonly id?: string;
  readonly outcome?: CallOutcome;
}

/** A recorded call that says no outcome testbud knows. */
export class CallOutcomeError extends TypeError {
  readonly _tag = "CallOutcomeError";
  constructor(call: HasOutcome) {
    super(
      `the call "${call.name ?? call.id ?? "?"}" in this trace carries no \`outcome\` testbud can read: ` +
        "`outcome` replaced `isError`. Write `outcome: { state }` with " +
        '"succeeded", "failed", "denied", or "unknown" and a `why`',
    );
    this.name = "CallOutcomeError";
  }
}

/**
 * The one reader of a call's outcome. A hand-built trace in the old `isError`
 * shape throws, naming the call: read leniently, a denied call would count as
 * a success.
 */
export function callOutcome(call: HasOutcome): CallOutcome {
  switch (call.outcome?.state) {
    case "succeeded":
    case "failed":
    case "denied":
    case "unknown":
      return call.outcome;
    case "~future":
    case undefined:
    default:
      throw new CallOutcomeError(call);
  }
}

/** Whether the call ran and came back without an error. */
export const callSucceeded = (call: HasOutcome): boolean =>
  callOutcome(call).state === "succeeded";
