/**
 * ASSERT: the gate. It receives the report as typed HANDLES and returns
 * claims; the engine judges them.
 *
 * A Stat is its own handle (its methods are the claims). A list becomes a
 * `GateList` with `every` only: no index, no `map`, not iterable, so a claim
 * list built with `.map` over an empty list cannot pass for "all passed". A
 * record becomes a `GateRecord` with its keys that hold a statistic, plus
 * `every`. Both are frozen class instances: no Proxy, no plain object under
 * them. `every` over no item is UNKNOWN.
 *
 * The returned claims are judged as returned: a promise, `undefined`, an empty
 * list and an item that is not a claim each fail the gate, never dropped.
 */
import {
  and,
  everyOf,
  isClaim,
  judgeClaim,
  type Claim,
  type ClaimCtx,
  type UnknownCause,
} from "./claim.js";
import { isStat, whileGating } from "./stat-store.js";

/** A list of handles: a claim over each item. */
export class GateList<E> {
  readonly #items: readonly E[];
  readonly #path: string;

  constructor(items: readonly E[], path: string) {
    this.#items = items;
    this.#path = path;
    Object.freeze(this);
  }

  /** A claim over each item; over none it is UNKNOWN. */
  every(f: (item: E) => Claim): Claim {
    return everyOf(this.#path, this.#items, f);
  }
}

/** A record of handles: its Stat-bearing keys, and a claim over each. */
export class GateRecord {
  readonly #fields: readonly unknown[];
  readonly #path: string;

  constructor(fields: readonly (readonly [string, unknown])[], path: string) {
    this.#fields = fields.map(([, v]) => v);
    this.#path = path;
    fields.forEach(([k, v]) => {
      Object.defineProperty(this, k, { value: v, enumerable: true });
    });
    Object.freeze(this);
  }

  /** A claim over each field that holds a statistic; over none it is UNKNOWN. */
  every(f: (field: unknown) => Claim): Claim {
    return everyOf(this.#path, this.#fields, f);
  }
}

const holdsStat = (x: unknown, depth = 0): boolean => {
  if (typeof x !== "object" || x === null || depth > 16) return false;
  return isStat(x) || Object.values(x).some((v) => holdsStat(v, depth + 1));
};

/** An empty list or record stays on the view: a claim over its items is UNKNOWN. */
const onView = (v: unknown): boolean =>
  holdsStat(v) ||
  (typeof v === "object" && v !== null && Object.keys(v).length === 0);

/** The gate's view of a report value. */
export function gateView(x: unknown, path: string): unknown {
  if (typeof x !== "object" || x === null || isStat(x)) return x;
  if (Array.isArray(x))
    return new GateList(
      x.map((v: unknown, i) => gateView(v, `${path}[${String(i)}]`)),
      path,
    );
  const fields = Object.entries(x).filter(([, v]) => onView(v));
  if (fields.some(([k]) => k === "every"))
    throw new TypeError(
      `${path}.every is a statistic of the report, and \`every\` is the gate's claim over a record's fields: rename the key`,
    );
  return new GateRecord(
    fields.map(([k, v]) => [k, gateView(v, `${path}.${k}`)] as const),
    path,
  );
}

/**
 * How a gate ended, and how many claims it returned: each is a check the run
 * made, so a passing gate is told apart from a file that checked nothing.
 */
export type GateVerdict =
  | { readonly verdict: "pass"; readonly claims: number }
  | {
      readonly verdict: "fail";
      readonly truth: "false" | "refused";
      readonly why: string;
      readonly claims: number;
    }
  | {
      readonly verdict: "fail";
      readonly truth: "unknown";
      /** Whether the evidence was lost, or is there and gave no answer. */
      readonly cause: UnknownCause;
      readonly why: string;
      readonly claims: number;
    };

const shown = (x: unknown): string =>
  typeof x === "string" ? JSON.stringify(x) : String(x);

const refused = (why: string): GateVerdict => ({
  verdict: "fail",
  truth: "refused",
  why,
  claims: 0,
});

const isThenable = (x: unknown): x is PromiseLike<unknown> =>
  typeof x === "object" &&
  x !== null &&
  typeof Reflect.get(x, "then") === "function";

/** The claims a gate returned, or why they are not a list of claims. */
function claimsOf(out: unknown): readonly Claim[] | GateVerdict {
  if (isThenable(out)) {
    Promise.resolve(out).catch(() => undefined);
    return refused(
      "the gate returned a promise: a gate is synchronous, it states claims over the report it is handed",
    );
  }
  if (out === undefined)
    return refused(
      "the gate returned nothing: return a claim or a list of claims",
    );
  const list: readonly unknown[] = Array.isArray(out) ? out : [out];
  if (list.length === 0) return refused("the gate made no claim");
  const stray = list.findIndex((c) => !isClaim(c));
  if (stray >= 0)
    return refused(
      `the gate's item ${String(stray)} is ${shown(list[stray])}, not a claim: a gate returns claims only, and a skipped one is an error, never dropped`,
    );
  return list.filter(isClaim);
}

function judged(
  claims: readonly Claim[] | GateVerdict,
  ctx: ClaimCtx,
): GateVerdict {
  if ("verdict" in claims) return claims;
  const r = judgeClaim(and(claims, "the gate"), ctx);
  const n = claims.length;
  if (r.v === "true") return { verdict: "pass", claims: n };
  const fail = { verdict: "fail", why: r.why, claims: n } as const;
  return r.v === "unknown"
    ? { ...fail, truth: r.v, cause: r.cause }
    : { ...fail, truth: "false" };
}

/** Run the gate over the report's view and judge its claims, Kleene AND. */
export function judgeGate(
  gate: (view: never) => unknown,
  report: unknown,
  ctx: ClaimCtx,
): GateVerdict {
  try {
    return whileGating(() =>
      judged(
        claimsOf(Reflect.apply(gate, undefined, [gateView(report, "report")])),
        ctx,
      ),
    );
  } catch (e) {
    return refused(
      `the gate threw: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
