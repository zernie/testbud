/**
 * CLAIMS: what a gate states about statistics, judged by the ENGINE in
 * three-valued (Kleene) logic: TRUE, FALSE, or UNKNOWN when a statistic it
 * reads has no evidence (`evidence.ts` says when) or its selector gives
 * anything but a finite number. Only TRUE passes: "no evidence" can never
 * pass. Every bar, selector and share is parsed when the claim is BUILT.
 *
 * Internal: the public spelling is a Stat's methods (`s.atLeast(0.9, sel)`).
 */
import {
  statFor,
  unknownK3,
  unknownOf,
  type ClaimCtx,
  type K3,
} from "./evidence.js";
import { parseShare } from "./share.js";

export {
  unknownK3,
  type ClaimCtx,
  type K3,
  type UnknownCause,
} from "./evidence.js";

/**
 * Per claim: the share of a statistic's runs an aggregator may exclude.
 *
 * @public
 */
export interface ClaimOptions {
  readonly excluded?: number;
}

const MINT = Symbol("claim");
const JUDGES = new WeakMap<object, (ctx: ClaimCtx) => K3>();
const TRUE: K3 = { v: "true", why: "" };

/**
 * A statement the engine judges, made only by a Stat's methods and `every`.
 *
 * @public
 */
export interface Claim {
  readonly "~unconstructible": never;
  /** What the claim states, for a reader. */
  readonly text: string;
}

/** The one implementation of {@link Claim}; no door exports it. */
class ClaimHandle implements Claim {
  declare readonly "~unconstructible": never;
  readonly text: string;
  readonly #claim = true;

  constructor(token: typeof MINT, text: string) {
    if (token !== MINT)
      throw new TypeError("a claim is made by a Stat's methods");
    this.text = text;
    Object.freeze(this);
  }

  /** Whether `x` is a claim. */
  static is(x: unknown): x is Claim {
    return x instanceof ClaimHandle && x.#claim;
  }
}

/** A claim that `judge` decides. */
export function makeClaim(text: string, judge: (ctx: ClaimCtx) => K3): Claim {
  const c = new ClaimHandle(MINT, text);
  JUDGES.set(c, judge);
  return c;
}

/** Whether `x` is a claim. */
export const isClaim = (x: unknown): x is Claim => ClaimHandle.is(x);

/** Judge `c`. */
export function judgeClaim(c: Claim, ctx: ClaimCtx): K3 {
  const judge = JUDGES.get(c);
  return judge === undefined
    ? unknownK3("not a claim", "inconclusive")
    : judge(ctx);
}

/**
 * Kleene AND: any FALSE is FALSE, else any UNKNOWN is UNKNOWN, one whose
 * evidence was lost first; over none, UNKNOWN.
 */
export function and(claims: readonly Claim[], what = "and()"): Claim {
  return makeClaim(what, (ctx) => {
    if (claims.length === 0)
      return unknownK3(`${what} of no claim is vacuous`, "inconclusive");
    const rs = claims.map((c) => judgeClaim(c, ctx));
    const no = rs.find((r) => r.v === "false");
    return no ?? unknownOf(rs) ?? TRUE;
  });
}

const shown = (x: unknown): string =>
  typeof x === "string" ? JSON.stringify(x) : String(x);

/** A claim's bar: a finite number, parsed when the claim is built. */
export function parseBar(claim: string, x: unknown): number {
  if (typeof x === "number" && Number.isFinite(x)) return x;
  throw new RangeError(
    `${claim} takes a finite number as its bar, got ${shown(x)}`,
  );
}

/** The excluded share a claim accepts (0 when none). */
export const parseExcluded = (o: ClaimOptions | undefined): number =>
  o?.excluded === undefined ? 0 : parseShare("excluded", o.excluded);

type Select = (...v: readonly unknown[]) => unknown;

/** A selector: a function, checked when the claim is built. */
export function parseSelect(claim: string, select: unknown): Select {
  if (typeof select !== "function")
    throw new TypeError(
      `${claim}: the selector must be a function, got ${shown(select)}`,
    );
  return (...v) => {
    const r: unknown = Reflect.apply(select, undefined, v);
    return r;
  };
}

interface Pick {
  readonly select: Select;
  readonly excluded: number;
  readonly text: string;
}

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** The selected value over `stats`, or why there is none. */
function selectOver(
  stats: readonly unknown[],
  ctx: ClaimCtx,
  pick: Pick,
): { readonly x: unknown } | K3 {
  const reads = stats.map((s) => statFor(s, ctx, pick.excluded));
  const missing = unknownOf(reads);
  if (missing !== undefined) return missing;
  const values = reads.map((r) => ("value" in r ? r.value : undefined));
  try {
    return { x: pick.select(...values) };
  } catch (e) {
    return unknownK3(`${pick.text}: ${errorText(e)}`, "inconclusive");
  }
}

/** How a numeric claim compares. */
export interface Bound {
  readonly select: unknown;
  readonly cmp: (x: number) => boolean;
  readonly opts?: ClaimOptions;
}

const finite = (text: string, x: unknown, cmp: (x: number) => boolean): K3 => {
  if (typeof x !== "number" || !Number.isFinite(x))
    return unknownK3(
      `${text}: the selector gave ${String(x)}, not a finite number`,
      "inconclusive",
    );
  return cmp(x) ? TRUE : { v: "false", why: `${text}: got ${String(x)}` };
};

/** A claim that the selected number satisfies `cmp`. */
export function numericClaim(
  stats: readonly unknown[],
  text: string,
  b: Bound,
): Claim {
  const pick = {
    select: parseSelect(text, b.select),
    excluded: parseExcluded(b.opts),
    text,
  };
  return makeClaim(text, (ctx) => {
    const r = selectOver(stats, ctx, pick);
    return "v" in r ? r : finite(text, r.x, b.cmp);
  });
}

const label = (text: string, x: unknown, expected: string): K3 => {
  if (typeof x !== "string")
    return unknownK3(
      `${text}: the selector gave ${String(x)}, not a string`,
      "inconclusive",
    );
  return x === expected ? TRUE : { v: "false", why: `${text}: got ${x}` };
};

/** A claim that the selected label equals `expected`. */
export function equalsClaim(
  stat: unknown,
  expected: unknown,
  b: Omit<Bound, "cmp">,
): Claim {
  if (typeof expected !== "string")
    throw new TypeError(
      `equals takes the expected value as a string, got ${shown(expected)}`,
    );
  const text = `equals ${expected}`;
  const pick = {
    select: parseSelect(text, b.select),
    excluded: parseExcluded(b.opts),
    text,
  };
  return makeClaim(text, (ctx) => {
    const r = selectOver([stat], ctx, pick);
    return "v" in r ? r : label(text, r.x, expected);
  });
}

const vacuous = (what: string): Claim =>
  makeClaim("every", () =>
    unknownK3(
      `${what} is empty: a claim over each of its items is a claim over none`,
      "inconclusive",
    ),
  );

/** A claim over each item; over NO item it is UNKNOWN, never TRUE. */
export function everyOf(
  what: string,
  items: readonly unknown[],
  f: unknown,
): Claim {
  const each = parseSelect(`${what}.every(f)`, f);
  if (items.length === 0) return vacuous(what);
  const claims = items.map((x) => each(x));
  const stray = claims.findIndex((c) => !isClaim(c));
  if (stray >= 0)
    throw new TypeError(
      `${what}.every(f): f gave ${shown(claims[stray])} for item ${String(stray)}, not a claim`,
    );
  return and(claims.filter(isClaim), `every item of ${what}`);
}
