/**
 * What an eval FILE holds: one eval (`export default defineEval({…})`) or
 * several named ones (`export default { tdd: defineEval({…}), … }`), read once
 * from the imported module into a value no later step has to check again.
 *
 * The key is the eval's name: `testbud eval file::tdd` runs it, and its lock is
 * a file of that name. So everything a key could not name, and every eval the
 * file declares and would silently never run, is refused here in one line that
 * says what to change.
 *
 * Pure.
 */
import * as R from "remeda";

import type { CallSite } from "./core/eval-load-phase.js";
import { keysRefusal } from "./eval-key.js";
import { isEvalDefinition, type KitEvalDefinition } from "./eval-define.js";

/** A definition as an eval file exports it. */
export type AnyEval = KitEvalDefinition<unknown, unknown, unknown>;

/** One eval of a file, by its key in the default export. */
export interface NamedEval {
  readonly key: string;
  readonly def: AnyEval;
}

/** An eval `defineEval` built in the file while it loaded. */
export interface DeclaredEval extends CallSite {
  readonly def: object;
}

/** What the file holds, or why it is refused. */
export type EvalFile =
  | { readonly kind: "lone"; readonly def: AnyEval }
  | { readonly kind: "named"; readonly evals: readonly NamedEval[] }
  /** The default export describes no eval at all: the author has to be shown the shape. */
  | { readonly kind: "none" }
  | { readonly kind: "refused"; readonly why: string };

/** The named exports testbud keeps for itself. */
const RESERVED_EXPORTS = ["config"] as const;

const SHAPE = "`export default { name: defineEval({…}) }`";

const refused = (why: string): EvalFile => ({ kind: "refused", why });

const isObject = (v: unknown): v is object =>
  typeof v === "object" && v !== null;

const entriesOf = (v: object): readonly (readonly [string, unknown])[] =>
  Object.entries(v);

/** An imported module, as far as this file reads it: `__esModule` marks one transpiled to CommonJS. */
interface ModuleObject {
  readonly default?: unknown;
  readonly __esModule?: unknown;
}

/** A module as its exports: `default` apart from the rest, through the CJS/ESM interop layer. */
interface Exports {
  readonly main: unknown;
  readonly others: readonly (readonly [string, unknown])[];
}

const moduleObject = (x: unknown): ModuleObject => (isObject(x) ? x : {});

/**
 * The exports of an imported module. A TypeScript file transpiled to CommonJS
 * holds its real exports one level down, in the `default` of the namespace, and
 * says so with `__esModule`; anything else is read as it is.
 */
function exportsOf(module: unknown): Exports {
  const outer = moduleObject(module);
  const inner = moduleObject(outer.default);
  const own = inner.__esModule === true ? inner : outer;
  return {
    main: own.default,
    // `module.exports`: the name Node gives a CommonJS module's whole export.
    others: entriesOf(own).filter(
      ([name]) => name !== "default" && name !== "module.exports",
    ),
  };
}

/** Why the default export as a whole cannot hold evals, or undefined. */
function containerRefusal(main: unknown): string | undefined {
  if (Array.isArray(main))
    return `the default export is a list, which names none of its evals: write ${SHAPE}`;
  if (main instanceof Promise)
    return `the default export is a promise: await it, or export the evals themselves, ${SHAPE}`;
  if (typeof main === "function")
    return `the default export is a function, and testbud never calls one: export the evals themselves, ${SHAPE}`;
  return undefined;
}

/** What an object that is no eval is, as a refusal names it. */
const objectKind = (value: object): string =>
  Object.values(value).some(isEvalDefinition)
    ? "an object of evals: evals go one level deep, so move them up"
    : "an object";

/** What `value` is, as a refusal names it. */
function kindOf(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (value instanceof Promise) return "a promise";
  if (isObject(value)) return objectKind(value);
  return value === undefined || value === null
    ? String(value)
    : `a ${typeof value}`;
}

/** Why one entry of the default export is not an eval, or undefined. */
function entryRefusal([key, value]: readonly [string, unknown]):
  | string
  | undefined {
  if (!isEvalDefinition(value))
    return `"${key}" in the default export is ${kindOf(value)}, not an eval: build it with \`defineEval({…})\``;
  return value.name === undefined
    ? undefined
    : `"${key}" also sets \`name\`: its key is its name, so remove \`name\``;
}

/** Why two keys hold one eval, or undefined: it would run, and be paid for, twice. */
function twinRefusal(evals: readonly NamedEval[]): string | undefined {
  const twin = evals.find((e) => evals.find((o) => o.def === e.def) !== e);
  const first = evals.find((e) => e.def === twin?.def);
  return twin === undefined || first === undefined
    ? undefined
    : `"${first.key}" and "${twin.key}" are the same eval, so it would run twice: keep one key`;
}

/** The pieces that say an object without a brand was meant as one eval. */
const PIECES = ["cases", "task", "score", "report"];

/** Whether an object that holds no eval was meant as one: it spells out a definition's pieces. */
const looksLikeOne = (main: object): boolean =>
  !Object.values(main).some(isEvalDefinition) && PIECES.some((p) => p in main);

/** The evals of an object default export, or why it is refused. */
function namedOf(main: object): EvalFile {
  const entries = entriesOf(main);
  if (entries.length === 0)
    return refused(
      `the default export is an empty object: add an eval, ${SHAPE}`,
    );
  if (looksLikeOne(main)) return { kind: "none" };
  const why =
    keysRefusal(Object.keys(main)) ??
    entries.map(entryRefusal).find((w) => w !== undefined);
  if (why !== undefined) return refused(why);
  const evals = entries.flatMap(([key, def]) =>
    isEvalDefinition(def) ? [{ key, def }] : [],
  );
  const twin = twinRefusal(evals);
  return twin === undefined ? { kind: "named", evals } : refused(twin);
}

function heldBy(main: unknown): EvalFile {
  if (isEvalDefinition(main)) return { kind: "lone", def: main };
  const container = containerRefusal(main);
  if (container !== undefined) return refused(container);
  return isObject(main) ? namedOf(main) : { kind: "none" };
}

/** The evals `file` would run. */
function runs(file: EvalFile): readonly object[] {
  if (file.kind === "lone") return [file.def];
  return file.kind === "named" ? file.evals.map((e) => e.def) : [];
}

const ADD = "add it to the default export, or delete it";

/** Why an eval of the file would never run, or undefined. */
function strayRefusal(
  file: EvalFile,
  others: Exports["others"],
  declared: readonly DeclaredEval[],
): string | undefined {
  const ran = runs(file);
  const exported = others.find(
    ([, v]) => isEvalDefinition(v) && !ran.includes(v),
  );
  if (exported !== undefined)
    return `\`export const ${exported[0]}\` is an eval outside the default export, so it would never run: write \`export default { ${exported[0]} }\``;
  const lost = declared.find((d) => !ran.includes(d.def));
  if (lost === undefined) return undefined;
  const at = lost.line === undefined ? "" : ` on line ${String(lost.line)}`;
  return `an eval declared${at} is not exported, so it would never run: ${ADD}`;
}

/**
 * The evals an imported eval file holds. `declared` is every eval
 * `defineEval` built in that file while it loaded: one of them outside the
 * default export is refused, since it would look measured and never run.
 */
export function evalFileOf(
  module: unknown,
  declared: readonly DeclaredEval[] = [],
): EvalFile {
  const { main, others } = exportsOf(module);
  const reserved = RESERVED_EXPORTS.find((name) =>
    others.some(([other]) => other === name),
  );
  if (reserved !== undefined)
    return refused(
      `the export \`${reserved}\` is reserved for testbud: rename it`,
    );
  const file = heldBy(main);
  if (file.kind === "refused" || file.kind === "none") return file;
  const stray = strayRefusal(
    file,
    others,
    R.uniqueBy(declared, (d) => d.def),
  );
  return stray === undefined ? file : refused(stray);
}
