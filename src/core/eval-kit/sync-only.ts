/**
 * A definition's `cases` and `task` are synchronous: the plan reads every
 * case and request before any run, and a promise there is data it cannot
 * hash. A JavaScript eval that returns one is refused by name, not read as
 * "not plain data" or "not a RunRequest".
 *
 * Pure.
 */

/** The refusal for a `cases` or `task` that returned a promise. */
export const asyncRefusal = (piece: "cases" | "task"): string =>
  `${piece} returned a Promise: ${piece} is synchronous; load data with a top-level await in the eval file`;

/** A promise met inside a battery, where no refusal can be returned: the plan turns it into one. */
class AsyncPiece extends TypeError {}

/** `value`, or a throw naming `piece` when it is a promise. */
export function syncOnly<T>(value: T, piece: "cases" | "task"): T {
  if (value instanceof Promise) throw new AsyncPiece(asyncRefusal(piece));
  return value;
}

/** What `f` returns, or `refused` of the refusal a battery threw for a promise; any other throw is left as thrown. */
export function refusingAsync<T>(f: () => T, refused: (why: string) => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof AsyncPiece) return refused(e.message);
    throw e;
  }
}
