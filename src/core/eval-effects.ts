/**
 * Whether a piece of an eval file can leave something behind for the rest of
 * the file to see: a changed shared value, a changed global, a file, a process.
 * Two evals of one file run in one process, so an eval's lock may leave its
 * neighbour's code out only when that code leaves nothing behind
 * (`src/core/eval-reach.ts`).
 *
 * The question is undecidable in general, so this answers it for the syntax
 * and the names it knows (`./eval-names.ts`), and calls everything else an
 * effect. A wrong "effect" costs a run asked for again; a wrong "none" would
 * show an old result as a current one. Read lexically: a function's body
 * counts whether or not it is ever called.
 */
import type TS from "typescript";
import {
  globalOf,
  importedFrom,
  importEffect,
  moduleCall,
  takenFrom,
  type EffectScope,
} from "./eval-module-facts.js";
import {
  CHANGES_FIRST,
  COPIES,
  isChanger,
  isFsReader,
  isProtoName,
  isPureGlobal,
  ITERATORS,
  safeMembersOf,
  TAKES_PATTERN,
  TAKES_THIS,
} from "./eval-names.js";
import { isOwn, methodOf, ownVariable } from "./eval-ownership.js";
import { isKnownSyntax } from "./eval-syntax.js";
import { bare, lineOf, runtimeNodes, type Node } from "./eval-source.js";
import { ts } from "./typescript-lazy.js";

type Rule = (node: Node, at: EffectScope) => string | undefined;

/** The first effect `node` can have, as a line and what was found there, or undefined. */
export function effectOf(
  node: Node,
  at: EffectScope,
  cut?: ReadonlySet<Node>,
): string | undefined {
  return runtimeNodes(node, cut)
    .flatMap((n) =>
      RULES.flatMap((rule) => rule(n, at) ?? []).map(
        (what) => `line ${String(lineOf(n))} ${what}`,
      ),
    )
    .at(0);
}

const unknownSyntax: Rule = (node) =>
  !isKnownSyntax(node)
    ? `has \`${firstLine(node)}\`, whose effects testbud does not follow`
    : undefined;

function firstLine(node: Node): string {
  const line = node.getText().split("\n")[0] ?? "";
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}

/** The member read directly off `node`: `cwd` in `process.cwd`. */
const memberOf = (node: Node): string | undefined =>
  ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node
    ? node.parent.name.text
    : undefined;

const isCallee = (node: Node): boolean =>
  ts.isCallExpression(node.parent) && node.parent.expression === node;

/** Whether `node` is the `require` of a `require("…")` that {@link loadsModule} reads. */
const isRequire = (node: Node): boolean =>
  node.getText() === "require" && moduleCall(node.parent) !== undefined;

/** Whether the use of the global `name` at `node` leaves nothing behind. */
function isSafeUse(name: string, node: Node): boolean {
  if (!isPureGlobal(name)) return isRequire(node);
  const safe = safeMembersOf(name);
  const member = memberOf(node) ?? "";
  return (
    safe === undefined ||
    (safe.has(member) && (!CHANGES_FIRST.has(member) || isCallee(node.parent)))
  );
}

const unknownGlobal: Rule = (node, at) => {
  const name = globalOf(node, at);
  if (name === undefined || isSafeUse(name, node)) return undefined;
  const used = memberOf(node) === undefined ? name : firstLine(node.parent);
  return `uses \`${used}\`, which other code can see`;
};

const loadsModule: Rule = (node, { modules }) => {
  const call = moduleCall(node);
  if (call === undefined) return undefined;
  if (call.specifier === undefined)
    return "loads a module whose name is computed";
  const names = takenFrom(node) ?? ["*"];
  const why = importEffect(modules(call.specifier, call.kind), names);
  return why === undefined ? undefined : `loads "${call.specifier}", ${why}`;
};

/** `fs` taken whole: each use must read one of its readers. */
const wholeFs: Rule = (node, at) => {
  const from = importedFrom(node, at);
  if (from?.facts.kind !== "readers" || from.imported !== "*") return undefined;
  return isFsReader(memberOf(node) ?? "")
    ? undefined
    : `uses \`${firstLine(node.parent)}\`, which can change the disk`;
};

const isAssignment = (node: Node): node is TS.BinaryExpression =>
  ts.isBinaryExpression(node) &&
  node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
  node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

const isStep = (
  node: Node,
): node is TS.PrefixUnaryExpression | TS.PostfixUnaryExpression =>
  (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
  [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(
    node.operator,
  );

/** What `node` writes to, or undefined when it writes nothing. */
function writtenBy(node: Node): Readonly<TS.Node> | undefined {
  if (isAssignment(node)) return node.left;
  if (isStep(node)) return node.operand;
  return (ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
    !ts.isVariableDeclarationList(node.initializer)
    ? node.initializer
    : undefined;
}

const writesShared: Rule = (node, at) => {
  const target = writtenBy(node);
  if (target === undefined || ownVariable(target, at) !== undefined)
    return undefined;
  const own =
    (ts.isPropertyAccessExpression(target) ||
      ts.isElementAccessExpression(target)) &&
    isOwn(target.expression, at);
  return own
    ? undefined
    : `changes \`${firstLine(target)}\`, which other code can see`;
};

/** The member a node reads, by a name or by a literal in brackets. */
function readName(node: Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isBindingElement(node))
    return (node.propertyName ?? node.name).getText();
  return ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
    ? node.argumentExpression.text
    : undefined;
}

const changesReceiver: Rule = (node, at) => {
  const name = readName(node);
  if (name === undefined || !(isChanger(name) || isProtoName(name)))
    return undefined;
  const own =
    !isProtoName(name) &&
    ts.isPropertyAccessExpression(node) &&
    isCallee(node) &&
    isOwn(node.expression, at);
  return own
    ? undefined
    : `uses \`${firstLine(node)}\`, which can change what other code sees`;
};

const changesArgument: Rule = (node, at) => {
  if (!ts.isCallExpression(node)) return undefined;
  if (ts.isElementAccessExpression(bare(node.expression)))
    return `calls \`${firstLine(node.expression)}\`, a method whose name is computed`;
  const method = methodOf(node) ?? "";
  const first = node.arguments.at(0);
  const shared =
    CHANGES_FIRST.has(method) && (first === undefined || !isOwn(first, at));
  return shared || (TAKES_THIS.has(method) && node.arguments.length > 1)
    ? `calls \`${firstLine(node)}\`, which can change what it is given`
    : undefined;
};

const keepsIterator: Rule = (node) => {
  if (!ts.isCallExpression(node) || !ITERATORS.has(methodOf(node) ?? ""))
    return undefined;
  return readAtOnce(node)
    ? undefined
    : `keeps the iterator \`${firstLine(node)}\`, which its first reader uses up`;
};

/** Whether an iterator is spread, looped over or handed to a call as soon as it is made; `Object.keys` answers an array. */
function readAtOnce(node: Readonly<TS.CallExpression>): boolean {
  const { parent, expression } = node;
  if (ts.isPropertyAccessExpression(expression))
    if (expression.expression.getText() === "Object") return true;
  return (
    ts.isSpreadElement(parent) ||
    ts.isForOfStatement(parent) ||
    (ts.isCallExpression(parent) &&
      parent.expression.getText() === "Array.from")
  );
}

/** A `RegExp`'s flags as written; `g` when they are computed; undefined for any other node. */
function patternFlags(node: Node): string | undefined {
  if (ts.isRegularExpressionLiteral(node))
    return node.text.slice(node.text.lastIndexOf("/"));
  if (!ts.isNewExpression(node) && !ts.isCallExpression(node)) return undefined;
  const flags = node.arguments?.at(1);
  if (flags === undefined || node.expression.getText() !== "RegExp")
    return undefined;
  return ts.isStringLiteral(flags) ? flags.text : "g";
}

const keepsPattern: Rule = (node) => {
  const flags = patternFlags(node);
  if (flags === undefined || !/[gy]/u.test(flags)) return undefined;
  const { parent } = node;
  return ts.isCallExpression(parent) &&
    TAKES_PATTERN.has(methodOf(parent) ?? "")
    ? undefined
    : `keeps the pattern \`${firstLine(node)}\`, which remembers where it last matched`;
};

/** A member the file defines under the name of a method that copies: its answer may be shared. */
const redefinesCopy: Rule = (node) => {
  const named =
    ts.isPropertyAssignment(node) ||
    ts.isShorthandPropertyAssignment(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isVariableDeclaration(node);
  const name = named ? node.name?.getText() : undefined;
  return name !== undefined && COPIES.has(name)
    ? `defines its own \`${name}\`, which may answer with a shared value`
    : undefined;
};

const RULES: readonly Rule[] = [
  unknownSyntax,
  unknownGlobal,
  loadsModule,
  wholeFs,
  writesShared,
  changesReceiver,
  changesArgument,
  keepsIterator,
  keepsPattern,
  redefinesCopy,
];
