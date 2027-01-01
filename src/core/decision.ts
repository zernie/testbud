/**
 * A decision a person may settle, with what happens when nobody is there written
 * beside it. `unattended` is a plain value: there is nothing to ask with, so an
 * unattended run cannot wait for an answer (#1712). Only `attended` gets `ask`.
 *
 * A function that returns a `Decision` does not know whether anybody is there.
 * `settle` (./audience.ts) does, and only the composition root calls it.
 */

/** Ask one question; resolves to the trimmed answer, `""` for a bare Enter. */
export type Ask = (question: string) => Promise<string>;

/**
 * `Unattended` is a type of its own, so "nobody was asked" can be kept apart from
 * "a person said no": `Decision<"run" | "declined", "headless">`.
 */
export interface Decision<Attended, Unattended = Attended> {
  readonly unattended: Unattended;
  readonly attended: (ask: Ask) => Promise<Attended>;
}

/** Already decided: the same value whoever is there, and no question. */
export function settled<T>(value: T): Decision<T> {
  return { unattended: value, attended: () => Promise.resolve(value) };
}

/** `decision` as if nobody were there, for a caller that must not ask. */
export function withoutAsking<Attended, Unattended>(
  decision: Readonly<Decision<Attended, Unattended>>,
): Decision<Attended | Unattended, Unattended> {
  return settled(decision.unattended);
}

/** A yes/no question that defaults to NO: true only for an explicit `y` / `yes`. */
export async function saysYes(ask: Ask, question: string): Promise<boolean> {
  return /^y(es)?$/i.test(await ask(question));
}
