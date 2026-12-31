/**
 * What each KIND of a rule's finding weighs, decided once per kind: a price for
 * the grade, or none and how `lint` treats it. A rule declares one table
 * (`RuleSpec.weights`); its findings name their kind and nothing else, and
 * `./apply-rules.ts` alone puts the weight on them.
 */
import { unique } from "remeda";

/** Broken for certain: it costs points, and `lint` keeps the rule's severity. */
export interface Priced<P extends string> {
  readonly price: P;
  readonly advisory?: never;
  readonly ceiling?: never;
}

/** No points: it works, it is not everybody's, or nobody knows that it is broken. */
export interface Unpriced {
  readonly price?: never;
  readonly advisory?: true;
  readonly ceiling?: "warn";
}

/** The part of a finding that says what it weighs. */
export type Weight<P extends string> = Priced<P> | Unpriced;

/** A new kind does not compile until somebody decides what it weighs. */
export type WeightByKind<Kind extends string, P extends string> = {
  readonly [K in Kind]: Weight<P>;
};

/** What a rule declares: its table, or that nothing it finds costs a point. */
export type Weights<P extends string> = "free" | WeightByKind<string, P>;

/** Shown with `⚠`: no points, and at most a warning in `lint`. */
export const UNSURE: Unpriced = { advisory: true, ceiling: "warn" };

/** Shown with `⚠` and no points; `lint` keeps the rule's severity. */
export const ADVICE: Unpriced = { advisory: true };

/** A defect that costs no points; `lint` keeps the rule's severity. */
export const UNCHARGED: Unpriced = {};

/** The prices a rule may charge, each once: those of its table. */
export const pricesOf = <P extends string>({
  weights,
}: {
  readonly weights: Weights<P>;
}): readonly P[] =>
  weights === "free"
    ? []
    : unique(
        Object.values(weights).flatMap(({ price }) =>
          price === undefined ? [] : [price],
        ),
      );

/**
 * The kinds of a table that may cost points: what needs a proof. A table whose
 * type forgot its kinds gives a name nobody can prove, so it does not compile.
 */
export type ChargedKind<W> = W extends "free"
  ? never
  : string extends keyof W
    ? "the table needs `as const`"
    : {
        [K in keyof W]: [Extract<W[K], { readonly price: string }>] extends [
          never,
        ]
          ? never
          : K;
      }[keyof W];
