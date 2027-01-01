/**
 * Who is there to settle a {@link Decision}. Made once per run by the composition
 * root; ESLint refuses an import of this module by app code, so a function that
 * decides cannot look, and cannot forget to look (#1712).
 */
import type { Ask, Decision } from "./decision.js";

/** Someone at the keyboard. */
export interface Person {
  readonly kind: "person";
  readonly ask: Ask;
}

/** No one to ask: a flag said so, the output is for a machine, or there is no terminal. */
export interface Nobody {
  readonly kind: "nobody";
}

export type Audience = Person | Nobody;

export const NOBODY: Nobody = { kind: "nobody" };

/** Settle `decision` with whoever is there. The one place a question gets asked. */
export function settle<Attended, Unattended>(
  audience: Audience,
  decision: Readonly<Decision<Attended, Unattended>>,
): Promise<Attended | Unattended> {
  return audience.kind === "person"
    ? decision.attended(audience.ask)
    : Promise.resolve(decision.unattended);
}

/**
 * The person left at a question (Ctrl-D, Ctrl-C). Not a no and not "nobody":
 * the run stops there, so nothing they did not agree to happens after it.
 */
export class LeftUnanswered extends Error {
  constructor() {
    super("stopped at a question: it was not answered");
  }
}
