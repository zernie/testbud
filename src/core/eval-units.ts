/**
 * An eval file cut into its units: each top-level variable, function and
 * import binding, and each eval of its default export. `src/core/eval-reach.ts`
 * follows the names from one eval's unit to the units it uses.
 */
import type TS from "typescript";
import { effectOf } from "./eval-effects.js";
import {
  boundBy,
  importEffect,
  moduleCall,
  type EffectScope,
  type Loaded,
} from "./eval-module-facts.js";
import {
  bare,
  lineOf,
  runtimeNodes,
  type EvalSource,
  type Node,
} from "./eval-source.js";
import { ts } from "./typescript-lazy.js";

/** One top-level piece of a file. */
export type Unit =
  /** A variable, a function, or the value of one entry of the default export. */
  | { readonly kind: "value"; readonly node: Node }
  /**
   * A module loaded, and the names taken from it here; a module taken whole
   * has none, since each use of it is read where it stands.
   */
  | {
      readonly kind: "import";
      readonly node: Node;
      readonly specifier: string;
      readonly names: readonly string[];
    }
  /** Any other statement: it runs, so nothing says which eval it is for. */
  | { readonly kind: "statement"; readonly node: Node };

const value = (node: Node): Unit => ({ kind: "value", node });

/** The names an import takes that exist at run time. */
function bindingsOf(node: Readonly<TS.ImportDeclaration>): readonly Node[] {
  const clause = node.importClause;
  if (clause === undefined) return [];
  const { name, namedBindings } = clause;
  const named =
    namedBindings === undefined || ts.isNamespaceImport(namedBindings)
      ? [namedBindings]
      : namedBindings.elements.filter((e) => !e.isTypeOnly);
  return [name && clause, ...named].filter((n) => n !== undefined);
}

function importUnits(node: Readonly<TS.ImportDeclaration>): readonly Unit[] {
  if (node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword) return [];
  const names = bindingsOf(node).flatMap((n): readonly Unit[] => {
    const bound = boundBy(n);
    if (bound === undefined) return [];
    const { specifier, imported } = bound;
    const taken = imported === "*" ? [] : [imported];
    return [{ kind: "import", node: n, specifier, names: taken }];
  });
  return names.length > 0 ? names : loadUnit(node, node.moduleSpecifier, []);
}

/** A module loaded by a statement that declares no name in the file. */
const loadUnit = (
  node: Node,
  from: Node | undefined,
  names: readonly string[],
): readonly Unit[] =>
  from !== undefined && ts.isStringLiteral(from)
    ? [{ kind: "import", node, specifier: from.text, names }]
    : [];

/** The names an `export … from` passes on, `*` for all of them. */
const passedOn = ({
  exportClause,
}: Readonly<TS.ExportDeclaration>): readonly string[] =>
  exportClause !== undefined && ts.isNamedExports(exportClause)
    ? exportClause.elements.map((e) => (e.propertyName ?? e.name).text)
    : ["*"];

/** The names `export { a }` gives other files, each as a use of `a`. */
export const exportedNames = (source: EvalSource): readonly Unit[] =>
  source.sf.statements
    .filter(ts.isExportDeclaration)
    .filter((s) => s.moduleSpecifier === undefined)
    .flatMap((s) => s.exportClause ?? [])
    .flatMap((c) => (ts.isNamedExports(c) ? [...c.elements] : []))
    .map((e) => value(e.propertyName ?? e.name));

/** The value `module.exports = …` gives, or undefined for any other statement. */
function commonExport(node: Node): Readonly<TS.Expression> | undefined {
  if (!ts.isExpressionStatement(node)) return undefined;
  const { expression } = node;
  return ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    expression.left.getText() === "module.exports"
    ? expression.right
    : undefined;
}

/** Statements that do nothing when the file runs: types, `;` and `"use strict"`. */
const isIdle = (node: Node): boolean =>
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) ||
  ts.isEmptyStatement(node) ||
  (ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression));

const isAmbient = (node: Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some(
    (m) => m.kind === ts.SyntaxKind.DeclareKeyword,
  );

/** What a file exports as its default, as units of their own. */
export const defaultUnits = (source: EvalSource): readonly Unit[] =>
  source.sf.statements.flatMap((s) => defaultIn(s) ?? []).map(value);

/** The units one statement declares; the default export is read by {@link defaultOf}. */
function unitsIn(node: Readonly<TS.Statement>): readonly Unit[] {
  if (ts.isImportDeclaration(node)) return importUnits(node);
  if (ts.isExportDeclaration(node))
    return node.isTypeOnly
      ? []
      : loadUnit(node, node.moduleSpecifier, passedOn(node));
  return declaredIn(node);
}

function declaredIn(node: Readonly<TS.Statement>): readonly Unit[] {
  if (isIdle(node) || defaultIn(node) !== undefined) return [];
  if (isAmbient(node)) return [{ kind: "statement", node }];
  return ts.isVariableStatement(node)
    ? node.declarationList.declarations.map(value)
    : [
        ts.isFunctionDeclaration(node)
          ? value(node)
          : { kind: "statement", node },
      ];
}

/** What `node` gives as the default export, or undefined when it gives none. */
function defaultIn(node: Node): Readonly<TS.Expression> | undefined {
  if (ts.isExportAssignment(node)) return node.expression;
  if (!ts.isExportDeclaration(node)) return commonExport(node);
  return node.moduleSpecifier === undefined ? renamedDefault(node) : undefined;
}

/** The variable `export { x as default }` names. */
function renamedDefault({
  exportClause,
}: Readonly<TS.ExportDeclaration>): Readonly<TS.Identifier> | undefined {
  if (exportClause === undefined || !ts.isNamedExports(exportClause))
    return undefined;
  const given = exportClause.elements.find((e) => e.name.text === "default");
  const name = given?.propertyName;
  return name !== undefined && ts.isIdentifier(name) ? name : undefined;
}

/** The variable `expression` names and what it holds, or undefined for anything but a `const`. */
export function heldBy(
  expression: Readonly<TS.Expression>,
  source: EvalSource,
): Readonly<TS.VariableDeclaration> | undefined {
  if (!ts.isIdentifier(expression)) return undefined;
  const found = source.declarationsOf(expression);
  const only =
    found.length === 1 ? found.find(ts.isVariableDeclaration) : undefined;
  return only !== undefined &&
    (ts.getCombinedNodeFlags(only) & ts.NodeFlags.Const) !== 0
    ? only
    : undefined;
}

/** The default export of a file: each eval by its key, or why its code does not say. */
export type DefaultExport =
  | {
      readonly kind: "evals";
      readonly evals: ReadonlyMap<string, Unit>;
      /** The variable the object is kept in, when the export names one. */
      readonly holder: Node | undefined;
    }
  | { readonly kind: "unclear"; readonly why: string };

const unclear = (why: string): DefaultExport => ({ kind: "unclear", why });

/** The key {@link defaultOf} gives the one eval of a file, which has none. */
export const LONE = "";

/** Read the default export of `source`: its evals by key, or with `lone` the one eval it is. */
export function defaultOf(source: EvalSource, lone = false): DefaultExport {
  const given = source.sf.statements.flatMap((s) => defaultIn(s) ?? []);
  const only = given.at(0);
  if (only === undefined || given.length > 1)
    return unclear("the file does not say in one place what it exports");
  const written = bare(only);
  if (lone)
    return {
      kind: "evals",
      evals: new Map([[LONE, value(only)]]),
      holder: undefined,
    };
  const holder = heldBy(written, source);
  const object = holder?.initializer ? bare(holder.initializer) : written;
  return ts.isObjectLiteralExpression(object)
    ? entriesOf(object, holder)
    : unclear(
        `line ${String(lineOf(object))} builds the default export instead of listing its evals`,
      );
}

function entriesOf(
  object: Readonly<TS.ObjectLiteralExpression>,
  holder: Node | undefined,
): DefaultExport {
  const entries = object.properties.map((p) => [p, entryOf(p)] as const);
  const odd = entries.find(([, entry]) => entry === undefined)?.[0];
  if (odd !== undefined)
    return unclear(
      `line ${String(lineOf(odd))} adds evals to the default export without writing out their names`,
    );
  const evals = new Map(entries.flatMap(([, entry]) => (entry ? [entry] : [])));
  return evals.size < entries.length
    ? unclear("the default export writes one name twice")
    : { kind: "evals", evals, holder };
}

/** The key and value of a property written out in full, or undefined for any other. */
function entryOf(
  p: Readonly<TS.ObjectLiteralElementLike>,
): readonly [string, Unit] | undefined {
  if (ts.isShorthandPropertyAssignment(p)) return [p.name.text, value(p)];
  if (!ts.isPropertyAssignment(p)) return undefined;
  const { name, initializer } = p;
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name)
    ? [name.text, value(initializer)]
    : undefined;
}

/** Every unit of `source`, each eval of `given` a unit of its own, in the order of the file. */
export function unitsOf(
  source: EvalSource,
  evals: ReadonlyMap<string, Unit>,
): readonly Unit[] {
  return [...source.sf.statements.flatMap(unitsIn), ...evals.values()].sort(
    (a, b) => a.node.getStart() - b.node.getStart(),
  );
}

/** What `unit` can leave behind for the rest of the file, or undefined. */
export function unitEffect(unit: Unit, at: EffectScope): string | undefined {
  const line = `line ${String(lineOf(unit.node))}`;
  switch (unit.kind) {
    case "value":
      return effectOf(unit.node, at);
    case "statement":
      return `${line} runs a statement when the file loads`;
    case "import": {
      const { specifier, names } = unit;
      const facts = at.modules(specifier, "import");
      const why = importEffect(facts, names);
      return why && `${line} imports "${specifier}", ${why}`;
    }
  }
}

/** The modules `unit` loads, outside the nodes of `cut`. */
export const loadedBy = (
  unit: Unit,
  cut: ReadonlySet<Node>,
): readonly Loaded[] =>
  unit.kind === "import"
    ? [{ specifier: unit.specifier, kind: "import" }]
    : runtimeNodes(unit.node, cut).flatMap(loadedAt);

function loadedAt(node: Node): readonly Loaded[] {
  const { specifier, kind } = moduleCall(node) ?? {};
  return specifier === undefined || kind === undefined
    ? []
    : [{ specifier, kind }];
}
