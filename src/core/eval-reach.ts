/**
 * The part of an eval file ONE of its evals can reach: its own expression and
 * every declaration and import that expression uses, followed name by name.
 * The eval's lock hashes that part, so an edit to a neighbour leaves its
 * recorded result standing and an edit to what they share does not.
 *
 * Two evals of a file run in one process, so the part is enough only when the
 * code left out can change nothing the eval sees. When that cannot be decided
 * the answer is the whole file and why: it asks for a run again too often,
 * never too seldom.
 */
import type TS from "typescript";
import { isHook, isTargets } from "./eval-hook-cut.js";
import {
  boundBy,
  type EffectScope,
  type Loaded,
  type ModuleView,
} from "./eval-module-facts.js";
import {
  bare,
  evalSourceOf,
  isReference,
  runtimeNodes,
  type EvalSource,
  type Node,
} from "./eval-source.js";
import { ts } from "./typescript-lazy.js";
import {
  defaultOf,
  defaultUnits,
  exportedNames,
  heldBy,
  loadedBy,
  LONE,
  unitEffect,
  unitsOf,
  type Unit,
} from "./eval-units.js";

interface Part {
  readonly kind: "part";
  readonly text: string;
  /** The modules only the rest of the file names. */
  readonly unreached: ReadonlySet<string>;
}

/** What one eval's lock hashes of its file. */
export type EvalReach =
  | Part
  | { readonly kind: "whole"; readonly text: string; readonly why: string };

/** The part an eval reaches, or why the code does not say. */
type Found = Part | { readonly kind: "unclear"; readonly why: string };

const unclear = (why: string): Found => ({ kind: "unclear", why });

/** A file cut into units, and the way from a name to the unit that declares it. */
interface Units extends EffectScope {
  readonly all: readonly Unit[];
  readonly holder: Node | undefined;
}

type Nodes = ReadonlySet<Node>;

const UNPARSED = "TypeScript cannot parse the file";

const NOTHING_CUT: Nodes = new Set();

/** The innermost unit `declaration` stands in. */
function unitAround(declaration: Node, units: Units): readonly Unit[] {
  const at = ts.findAncestor(declaration, (n) =>
    units.all.some((u) => u.node === n),
  );
  return units.all.filter((u) => u.node === at);
}

/** The units whose names `unit` uses, outside the nodes of `cut`. */
const usedBy = (unit: Unit, units: Units, cut: Nodes): readonly Unit[] =>
  unit.kind === "import" ? [] : usedIn(unit.node, units, cut);

const usedIn = (node: Node, units: Units, cut: Nodes): readonly Unit[] =>
  runtimeNodes(node, cut)
    .filter(isReference)
    .flatMap((name) => units.source.declarationsOf(name))
    .flatMap((declaration) => unitAround(declaration, units));

/** `from` and every unit it reaches. */
function reachOf(
  from: readonly Unit[],
  units: Units,
  cut: Nodes = NOTHING_CUT,
): ReadonlySet<Unit> {
  const next = new Set([
    ...from,
    ...from.flatMap((u) => usedBy(u, units, cut)),
  ]);
  return next.size === new Set(from).size
    ? next
    : reachOf([...next], units, cut);
}

/** The first effect `from` or anything it reaches can have. */
const effectAmong = (from: readonly Unit[], units: Units): string | undefined =>
  [...reachOf(from, units)].flatMap((u) => unitEffect(u, units) ?? []).at(0);

/** The `defineEval({ … })` an eval is, followed through the variable that keeps it. */
function definitionOf(
  node: Node,
  units: Units,
): Readonly<TS.CallExpression> | undefined {
  const written = ts.isShorthandPropertyAssignment(node) ? node.name : node;
  if (!ts.isExpression(written)) return undefined;
  const value = bare(written);
  if (ts.isCallExpression(value)) return value;
  const held = heldBy(value, units.source)?.initializer;
  return held === undefined ? undefined : definitionOf(held, units);
}

/** Whether `callee` is testbud's own `defineEval`, imported by the file. */
function isDefineEval(callee: Node, { source, modules }: Units): boolean {
  if (!isReference(callee)) return false;
  const bound = source.declarationsOf(callee).map(boundBy).at(0);
  return (
    bound?.imported === "defineEval" &&
    modules(bound.specifier, "import").kind === "testbud"
  );
}

/** Whether all `from` reaches stands in the file itself or in testbud. */
const isOwnOrTestbud = (from: Unit, units: Units): boolean =>
  [...reachOf([from], units)]
    .flatMap((u) => loadedBy(u, NOTHING_CUT))
    .every((m) => units.modules(m.specifier, m.kind).kind === "testbud");

/**
 * The properties of the eval `root` its lock's hash of the code leaves out,
 * since they change nothing the run saw: the hooks a replay runs again, and
 * its `targets`, whose values each target's lock hashes for itself. Targets
 * that read another module of the project stay in: no lock hashes that one.
 */
function uncounted(root: Unit, units: Units): Nodes {
  const call = definitionOf(root.node, units);
  const spec = call?.arguments.at(0);
  if (call === undefined || !isDefineEval(call.expression, units))
    return NOTHING_CUT;
  if (spec === undefined || !ts.isObjectLiteralExpression(spec))
    return NOTHING_CUT;
  return new Set(
    spec.properties.filter((p) => {
      const unit: Unit = { kind: "value", node: p };
      const apart = isHook(p) || (isTargets(p) && isOwnOrTestbud(unit, units));
      return apart && effectAmong([unit], units) === undefined;
    }),
  );
}

/** The text of `unit` with each node of `cut` taken out, and the comma after it. */
function textOf(unit: Unit, cut: Nodes): string {
  const { node } = unit;
  const text = node.getText();
  const from = node.getStart();
  const own = [...cut]
    .filter((c) => c.pos >= from && c.end <= node.end)
    .sort((a, b) => b.pos - a.pos);
  const left = own.reduce((out, c) => {
    const rest = out.slice(c.end - from).replace(/^\s*,/u, "");
    return out.slice(0, c.pos - from) + rest;
  }, text);
  return unit.kind === "import"
    ? JSON.stringify([ts.SyntaxKind[node.kind], left, importText(node)])
    : left;
}

/** Where an import binding comes from, with its attributes. */
function importText(node: Node): string {
  const from = ts.findAncestor(node, ts.isImportDeclaration);
  return from === undefined
    ? ""
    : `${from.moduleSpecifier.getText()} ${from.attributes?.getText() ?? ""}`;
}

/** What the eval called `key` reaches, given that the rest of `units` changes nothing it sees. */
function partOf(root: Unit, units: Units, cut: Nodes): Found {
  const reached = reachOf([root], units, cut);
  const rest = units.all.filter(
    (u) => !reached.has(u) && u.node !== units.holder,
  );
  const effect = effectAmong(rest, units);
  if (effect !== undefined) return unclear(effect);
  const named = new Set(
    [...reached].flatMap((u) => loadedBy(u, cut)).map((m) => m.specifier),
  );
  return {
    kind: "part",
    text: JSON.stringify(
      units.all.filter((u) => reached.has(u)).map((u) => textOf(u, cut)),
    ),
    unreached: new Set(
      units.all
        .flatMap((u) => loadedBy(u, NOTHING_CUT))
        .map((m) => m.specifier)
        .filter((s) => !named.has(s)),
    ),
  };
}

function reachIn(
  source: EvalSource,
  key: string | undefined,
  modules: ModuleView,
): Found {
  const given = defaultOf(source, key === undefined);
  if (given.kind === "unclear") return given;
  const root = given.evals.get(key ?? LONE);
  if (root === undefined)
    return unclear(
      `the default export does not write out the name "${key ?? LONE}"`,
    );
  const all = unitsOf(source, given.evals);
  const units: Units = { source, modules, all, holder: given.holder };
  return partOf(root, units, uncounted(root, units));
}

/** What the lock of the eval `key`, or of the file's one eval, hashes of its file, whose text is `text`. */
export function evalReach(
  file: { readonly name: string; readonly text: string },
  key: string | undefined,
  modules: ModuleView,
): EvalReach {
  const { name, text } = file;
  const source = evalSourceOf(name, text);
  const found =
    source === undefined ? unclear(UNPARSED) : reachIn(source, key, modules);
  return found.kind === "part"
    ? found
    : { kind: "whole", text, why: found.why };
}

/** What one module of the project does, apart from what the modules it loads do. */
export interface ModuleReading {
  /** The first way it can leave something behind for other code to see. */
  readonly effect: string | undefined;
  readonly loads: readonly Loaded[];
}

/** Read the module `file`, whose own imports `modules` tells apart. */
export function readModule(
  file: { readonly name: string; readonly text: string },
  modules: ModuleView,
): ModuleReading {
  const source = evalSourceOf(file.name, file.text);
  if (source === undefined) return { effect: UNPARSED, loads: [] };
  const at = { source, modules };
  const units = [
    ...unitsOf(source, new Map()),
    ...defaultUnits(source),
    ...exportedNames(source),
  ];
  return {
    effect: units.flatMap((u) => unitEffect(u, at) ?? []).at(0),
    loads: units.flatMap((u) => loadedBy(u, NOTHING_CUT)),
  };
}
