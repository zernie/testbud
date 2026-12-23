/**
 * Which evals of a file a command runs, and on which of their targets: what
 * `file::name::target` picks (`./eval-pick.ts`), read against what the file
 * holds (`./eval-file.ts`). A pick that names nothing is refused with what
 * there is to name.
 *
 * Pure.
 */
import type { AnyEval, EvalFile, NamedEval } from "./eval-file.js";
import { KEY_MARK } from "./eval-lock-files.js";
import type { EvalPick } from "./eval-pick.js";
import { targetNames } from "./eval-targets.js";

/** One eval to run: its key when it has one, and the description, or whatever the file exports in its place. */
export interface Chosen {
  readonly key?: string;
  readonly def: AnyEval | undefined;
  /** The targets picked; every one when absent. */
  readonly only?: readonly string[];
}

/** The evals a command runs of a file, or why none can be. */
type Choice =
  | { readonly kind: "evals"; readonly evals: readonly Chosen[] }
  | { readonly kind: "refused"; readonly why: string };

const refusedPick = (why: string): Choice => ({ kind: "refused", why });

/** The evals of `held` that `picks` name: every one without picks. Pure. */
export function chosenOf(
  held: EvalFile,
  picks: readonly EvalPick[] | undefined,
): Choice {
  switch (held.kind) {
    case "refused":
      return held;
    case "none":
      return { kind: "evals", evals: [{ def: undefined }] };
    case "lone":
      return picks === undefined
        ? { kind: "evals", evals: [{ def: held.def }] }
        : loneTargets(held.def, picks);
    case "named":
      return pickedOf(held.evals, picks);
  }
}

/** What a pick names after the file, as the command wrote it. */
const wordsOf = ({ name, target }: EvalPick): string =>
  [name, target]
    .flatMap((n) => (n === undefined ? [] : [KEY_MARK, n]))
    .join("");

/** The targets of a file's one eval, which has no name, that `picks` name. */
function loneTargets(def: AnyEval, picks: readonly EvalPick[]): Choice {
  const has = targetNames(def);
  const odd = picks.find((p) => p.target !== undefined || has.length === 0);
  if (odd !== undefined) {
    const instead =
      has.length === 0
        ? "run it without"
        : `name one of its targets (${has.join(", ")}) after the file, not`;
    return refusedPick(
      `the file holds one eval, with no name: ${instead} \`${wordsOf(odd)}\``,
    );
  }
  const names = picks.map((p) => p.name);
  const why = noTarget(names, has, "the file's one eval");
  return why === undefined
    ? { kind: "evals", evals: [{ def, only: names }] }
    : refusedPick(why);
}

/** Why the eval called `what` has not every target of `names`, or undefined. */
function noTarget(
  names: readonly string[],
  has: readonly string[],
  what: string,
): string | undefined {
  const missing = names.find((n) => !has.includes(n));
  if (missing === undefined) return undefined;
  return has.length === 0
    ? `${what} has no targets: run it without \`${KEY_MARK}${missing}\``
    : `${what} has no target "${missing}": it has ${has.join(", ")}`;
}

function pickedOf(
  evals: readonly NamedEval[],
  picks: readonly EvalPick[] | undefined,
): Choice {
  if (picks === undefined) return { kind: "evals", evals };
  const missing = picks.find((p) => !evals.some((e) => e.key === p.name));
  if (missing !== undefined)
    return refusedPick(
      `the file has no eval "${missing.name}": it has ${evals.map((e) => e.key).join(", ")}`,
    );
  const chosen = evals.flatMap((e) => {
    const of = picks.filter((p) => p.name === e.key);
    return of.length === 0 ? [] : [narrowed(e, of)];
  });
  const why = chosen
    .flatMap(
      (c) =>
        // `?? []`: an eval whose targets are right must not hide a wrong one after it.
        noTarget(c.only ?? [], targetNames(c.def), `"${c.key}"`) ?? [],
    )
    .at(0);
  return why === undefined
    ? { kind: "evals", evals: chosen }
    : refusedPick(why);
}

/** `e` on the targets `picks` name of it; one that names the whole eval takes them all. */
function narrowed(
  e: NamedEval,
  picks: readonly EvalPick[],
): NamedEval & { readonly only?: readonly string[] } {
  const only = picks.flatMap((p) => p.target ?? []);
  return only.length < picks.length ? e : { ...e, only };
}
