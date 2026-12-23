/**
 * A fact a harness writes about a run (its cost, its tokens, its turn count),
 * or why it wrote none.
 *
 * WHY A UNION AND NOT A NUMBER: a field can be absent for more than one reason
 * (a harness that never reports USD, a run the timeout killed before its final
 * event, an event that lacks the key), and every one of them used to read as
 * `0`. A cost gate then passed on a harness that reports no cost, and a
 * timed-out run averaged in as a free one. The parsers write `unreported` with
 * the reason instead, and every reader decides what "not reported" means for
 * it: a total counts the runs it could not add, a check says it cannot tell.
 *
 * Pure: types and constructors only.
 */
import { futureArm } from "./future.js";

/**
 * A fact the harness reported for one run, or why it reported none. Narrow on
 * `state` before reading `value`; an `unreported` field is never a 0. Every
 * state but `reported` carries `why`. New states may be added in a minor
 * release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type Reported<T> =
  | { readonly state: "reported"; readonly value: T }
  | {
      readonly state: "unreported";
      /** The harness whose run lacks the fact. */
      readonly harness: string;
      /** Why the run carries no value for it. */
      readonly why: string;
    }
  | {
      readonly state: "~future";
      /** Every state but `reported` says why, so `x.why` reads after one test. */
      readonly why: string;
      readonly "~unconstructible": never;
    };

/**
 * The value `r` holds, or what `none` makes of the harness's reason for
 * holding none.
 */
export function reportedOr<T>(
  r: Reported<T>,
  none: (r: { readonly harness: string; readonly why: string }) => T,
): T {
  switch (r.state) {
    case "reported":
      return r.value;
    case "unreported":
      return none(r);
    case "~future":
      return futureArm(r);
  }
}

/** `value`, as reported. */
export const reported = <T>(value: T): Reported<T> => ({
  state: "reported",
  value,
});

/** No value: `harness` wrote none, for `why`. */
export const unreported = <T>(harness: string, why: string): Reported<T> => ({
  state: "unreported",
  harness,
  why,
});

/** A finite number from a harness's own JSON, or `unreported` for `why`. */
export function reportedNumber(
  v: unknown,
  harness: string,
  why: string,
): Reported<number> {
  return typeof v === "number" && Number.isFinite(v)
    ? reported(v)
    : unreported(harness, why);
}

/**
 * The sum of what was reported, and how many runs reported nothing. A total
 * over a list with unreported entries is a total over the reported ones only;
 * the count says how many it could not add, so it is never read as complete.
 */
export function totalReported<T>(
  xs: readonly Reported<T>[],
  read: (value: T) => number,
): { readonly total: number; readonly unreported: number } {
  return xs.reduce(
    (acc, x) =>
      x.state === "reported"
        ? { ...acc, total: acc.total + read(x.value) }
        : { ...acc, unreported: acc.unreported + 1 },
    { total: 0, unreported: 0 },
  );
}
