/**
 * THE LEDGER: whether the planned runs left enough evidence for the eval to be
 * read at all, counted before `report` runs (`./engine.ts`). A case whose lost
 * runs exceed the declared `missing` share is short; a run a stop never
 * started is short whatever the share.
 */
import type { Outcome } from "./execute.js";
import { badLeaf } from "./samples.js";

/** Why a run left no evidence, or undefined for one that did. */
const lostWhy = (o: Outcome): string | undefined => {
  if (o.kind !== "scored") return o.why;
  return o.value === undefined
    ? "the score is undefined"
    : badLeaf(o.value, "the score");
};

/** At most this many distinct reasons are printed. */
const MAX_REASONS = 3;

/**
 * Why the per-case ledger says the evidence is short, or undefined: the short
 * cases, and why their runs were lost (each case's first reason, each
 * distinct reason once), so the cause is on the line that fails the eval.
 */
export function ledgerWhy(
  outcomes: readonly Outcome[],
  cases: number,
  missing: number,
): string | undefined {
  const short = Array.from({ length: cases }, (_, i) => {
    const runs = outcomes.filter((o) => o.index === i);
    const lost = runs.flatMap((o) => lostWhy(o) ?? []);
    return { i, n: runs.length, m: lost.length, why: lost.at(0) };
  }).filter((g) => g.n > 0 && g.m / g.n > missing);
  if (short.length === 0) return undefined;
  const named = short
    .slice(0, 3)
    .map((g) => `case ${String(g.i)} ${String(g.m)} of ${String(g.n)}`)
    .join(", ");
  const more = short.length > 3 ? ` and ${String(short.length - 3)} more` : "";
  const reasons = [...new Set(short.flatMap((g) => g.why ?? []))].slice(
    0,
    MAX_REASONS,
  );
  return `no evidence beyond the declared share ${String(missing)}: ${named}${more}; lost because ${reasons.join("; ")}`;
}

/**
 * Why runs a stop never started leave the eval incomplete, or undefined: a
 * stop (the budget, or a loss every later run would meet) is never inside the
 * declared `missing` share, whatever its size, since what it left unrun was
 * never a sample of the eval.
 */
export function notRunWhy(outcomes: readonly Outcome[]): string | undefined {
  const stopped = outcomes.filter((o) => o.kind === "not-run");
  const first = stopped.at(0);
  return (
    first &&
    `${String(stopped.length)} of ${String(outcomes.length)} planned runs never started, and a stop is never inside the declared missing share: ${first.why}`
  );
}
