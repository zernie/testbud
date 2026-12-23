/**
 * What a plan's finished runs are to the engine: sound, or stopped by a bug in
 * the eval's own scorer; and the sound ones as the Samples `report` reduces.
 *
 * Pure.
 */
import { seal } from "../future.js";
import type { Outcome } from "./execute.js";
import type { Plan } from "./plan.js";
import {
  makeSamples,
  type Dropped,
  type Sample,
  type Samples,
} from "./samples.js";

/** A lost outcome as the samples keep it: an errored or never-started one with what ended it. */
const droppedOf = <C>([o, c]: readonly [Lost, C]): Dropped<C> => ({
  case: c,
  index: o.index,
  trial: o.trial,
  ...(o.kind === "cannot-tell"
    ? { reason: o.kind }
    : { reason: "errored" as const, cause: o.cause }),
  why: o.why,
});

/** An outcome the ledger can count: scored, or lost for a reason the eval allows. */
export type Sound = Exclude<Outcome, { readonly kind: "broken" | "halted" }>;
type Scored = Extract<Outcome, { readonly kind: "scored" }>;
type Lost = Exclude<Sound, { readonly kind: "scored" }>;

const isScored = (o: Sound): o is Scored => o.kind === "scored";
const isLost = (o: Sound): o is Lost => o.kind !== "scored";

/**
 * The outcomes when no scorer broke, or why one did: a scorer that threw
 * anything but "cannot tell" is a bug in the eval, so it fails the eval
 * outright instead of being counted as a lost run under `missing`.
 */
export function soundOf(
  outcomes: readonly Outcome[],
): { readonly sound: readonly Sound[] } | { readonly why: string } {
  const broken = outcomes.find((o) => o.kind === "broken");
  if (broken !== undefined)
    return {
      why: `${broken.why} (case ${String(broken.index)}, trial ${String(broken.trial)}): a bug in the eval, not a lost run`,
    };
  return {
    sound: outcomes.flatMap((o) =>
      o.kind === "broken" || o.kind === "halted" ? [] : [o],
    ),
  };
}

function withCase<O extends Outcome, C>(
  os: readonly O[],
  p: Plan<C>,
): readonly (readonly [O, C])[] {
  return os.flatMap((o) => {
    const c = p.cases.at(o.index);
    return c === undefined ? [] : [[o, c] as const];
  });
}

/** The plan's Samples over its finished runs. */
export function samplesOf<C, V>(
  outcomes: readonly Sound[],
  p: Plan<C>,
  root: object,
): Samples<C, V> {
  const scored = withCase(outcomes.filter(isScored), p).map(
    ([o, c]): Sample<C, V> =>
      seal<Sample<C, V>>({
        case: c,
        index: o.index,
        trial: o.trial,
        usage: o.usage,
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- def.score produced it, so it is the scorer's V; badLeaf in makeSamples checks it is evidence.
        value: o.value as V,
      }),
  );
  const dropped = withCase(outcomes.filter(isLost), p).map(droppedOf);
  return makeSamples(scored, dropped, root);
}
