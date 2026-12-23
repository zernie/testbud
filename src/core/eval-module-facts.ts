/**
 * What an eval file's modules can leave behind, by how the file names them:
 * its imports, `import("…")` and `require("…")`. Which file a specifier is,
 * and what that file does, the host answers (`src/host/eval-modules.io.ts`);
 * this module reads the names in the source.
 */
import { isChanger, isFsReader } from "./eval-names.js";
import type { EvalSource, Node } from "./eval-source.js";
import { isReference } from "./eval-source.js";
import { ts } from "./typescript-lazy.js";

/** What loading and calling a module can leave behind. */
export type ModuleFacts =
  /** testbud itself, whose functions keep nothing between two evals. */
  | { readonly kind: "testbud" }
  /** A Node module whose functions change nothing shared. */
  | { readonly kind: "builtin" }
  /** `node:fs`: nothing through its readers, anything through the rest. */
  | { readonly kind: "readers" }
  /** A file of the project read the same way, and found to leave nothing behind. */
  | { readonly kind: "project" }
  | { readonly kind: "unknown"; readonly why: string };

/** How a specifier written in the file is told apart; the host resolves it. */
export type ModuleView = (
  specifier: string,
  kind: "import" | "require",
) => ModuleFacts;

/** A file being read, and the modules it can name. */
export interface EffectScope {
  readonly source: EvalSource;
  readonly modules: ModuleView;
}

/** A module the file loads by name. */
export interface Loaded {
  readonly specifier: string;
  readonly kind: "import" | "require";
}

interface ModuleCall {
  readonly specifier: string | undefined;
  readonly kind: "import" | "require";
}

/** Whether a call loads a module, and how. */
function loaderOf(callee: Node): ModuleCall["kind"] | undefined {
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return "import";
  return ts.isIdentifier(callee) && callee.text === "require"
    ? "require"
    : undefined;
}

/** The module an `import(…)` or `require(…)` call loads; undefined for any other node. */
export function moduleCall(node: Node): ModuleCall | undefined {
  if (!ts.isCallExpression(node)) return undefined;
  const kind = loaderOf(node.expression);
  const arg = node.arguments.at(0);
  const specifier =
    arg !== undefined && ts.isStringLiteral(arg) ? arg.text : undefined;
  return kind && { kind, specifier };
}

/** The names `{ a, b: c }` takes off the call on its right. */
export function takenFrom(call: Node): readonly string[] | undefined {
  const { parent } = call;
  if (!ts.isVariableDeclaration(parent)) return undefined;
  if (!ts.isObjectBindingPattern(parent.name)) return undefined;
  return parent.name.elements.map((e) =>
    e.dotDotDotToken ? "*" : (e.propertyName ?? e.name).getText(),
  );
}

/** What taking `names` (`*` for the whole module) from a module can leave behind. */
export function importEffect(
  facts: ModuleFacts,
  names: readonly string[],
): string | undefined {
  switch (facts.kind) {
    case "testbud":
    case "project":
      return undefined;
    case "unknown":
      return facts.why;
    case "builtin":
      return names.some(isChanger)
        ? "which changes what others see"
        : undefined;
    case "readers":
      return names.every(isFsReader) ? undefined : "which can change the disk";
  }
}

/** What an import binding declared in the file is bound to. */
export interface Bound {
  readonly specifier: string;
  /** The name it has in that module; `*` for the whole module or its default. */
  readonly imported: string;
}

/** What `declaration` imports, or undefined when it is no import binding. */
export function boundBy(declaration: Node): Bound | undefined {
  const from = ts.findAncestor(declaration, ts.isImportDeclaration);
  if (from === undefined || !ts.isStringLiteral(from.moduleSpecifier))
    return undefined;
  const imported = ts.isImportSpecifier(declaration)
    ? (declaration.propertyName ?? declaration.name).text
    : "*";
  return {
    specifier: from.moduleSpecifier.text,
    imported: imported === "default" ? "*" : imported,
  };
}

/** The facts of the module `node` is imported from, or undefined for any other name. */
export function importedFrom(
  node: Node,
  { source, modules }: EffectScope,
): (Bound & { readonly facts: ModuleFacts }) | undefined {
  if (!isReference(node)) return undefined;
  const bound = source.declarationsOf(node).map(boundBy).at(0);
  return bound && { ...bound, facts: modules(bound.specifier, "import") };
}

/** The global `node` names, or undefined for a name this file declares. */
export const globalOf = (
  node: Node,
  { source }: EffectScope,
): string | undefined =>
  isReference(node) && source.declarationsOf(node).length === 0
    ? node.text
    : undefined;
