/**
 * What a scorer's answer makes of a run (`./execute.ts`): a value, "cannot
 * tell" (`ctx.cannotTell`, or a thrown `CannotTellError`: a judge with no
 * verdict), or a bug in the eval (any other throw), and the agent's own
 * strings the report's provenance rule reads.
 *
 * Pure, apart from awaiting the scorer.
 */
import { CannotTellError, cannotTellWhy } from "../cannot-tell-error.js";
import { isCannotTell } from "./cannot-tell.js";
import type { Run } from "./run.js";

/** The agent's own strings of `run`: its output and every reply it ended a turn with. */
export const agentOf = (run: Run): readonly string[] => [
  run.output,
  ...(run.replies.observable ? run.replies.items : []),
];

const message = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** A scorer's throw: "cannot tell" is a lost run, anything else a bug in the eval. */
const thrown = (
  e: unknown,
): { readonly kind: "cannot-tell" | "broken"; readonly why: string } =>
  e instanceof CannotTellError
    ? { kind: "cannot-tell", why: cannotTellWhy(e) }
    : { kind: "broken", why: `the scorer threw: ${message(e)}` };

/** What a scorer's answer, or its throw, makes of the run. */
export async function scoredOrThrown(
  score: () => unknown,
): Promise<
  | { readonly kind: "scored"; readonly value: unknown }
  | { readonly kind: "cannot-tell" | "broken"; readonly why: string }
> {
  try {
    const v: unknown = await score();
    return isCannotTell(v)
      ? { kind: "cannot-tell", why: v.why }
      : { kind: "scored", value: v };
  } catch (e) {
    return thrown(e);
  }
}
