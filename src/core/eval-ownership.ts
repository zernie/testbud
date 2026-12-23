/**
 * Whether a value an eval file changes is one only the changing function
 * holds: made on the spot, or kept in its own `const`. A change to such a
 * value is seen by nobody else (`./eval-effects.ts`).
 */
import type TS from "typescript";
import {
  globalOf,
  importedFrom,
  type EffectScope,
} from "./eval-module-facts.js";
import { CALLS_NOW, COPIES, isChanger } from "./eval-names.js";
import { bare, isReference, type Node } from "./eval-source.js";
import { ts } from "./typescript-lazy.js";

/**
 * The function `node` runs in, read past a function handed straight to an
 * array method that calls it before it answers; undefined at the top level.
 */
function scopeOf(node: Node): Node | undefined {
  const fn = ts.findAncestor(node.parent, ts.isFunctionLike);
  return fn !== undefined && calledNow(fn) ? (scopeOf(fn) ?? fn) : fn;
}

const calledNow = (fn: Node): boolean =>
  ts.isCallExpression(fn.parent) &&
  fn.parent.expression !== fn &&
  CALLS_NOW.has(methodOf(fn.parent) ?? "");

/** The method a call names: `push` in `xs.push(1)`. */
export const methodOf = (
  call: Readonly<TS.CallExpression | TS.NewExpression>,
): string | undefined =>
  ts.isPropertyAccessExpression(call.expression)
    ? call.expression.name.text
    : undefined;

/** The one variable or parameter `node` names in the very function that uses it. */
export function ownVariable(
  node: Node,
  { source }: EffectScope,
): Node | undefined {
  if (!isReference(node)) return undefined;
  const found = source.declarationsOf(node);
  const only = found.length === 1 ? found[0] : undefined;
  const scope = scopeOf(node);
  return only !== undefined && scope !== undefined && scopeOf(only) === scope
    ? only
    : undefined;
}

/** Whether `node` is a value made on the spot, or a `const` of the same function holding one. */
export function isOwn(node: Readonly<TS.Expression>, at: EffectScope): boolean {
  const value = bare(node);
  if (isFresh(value, at)) return true;
  const held = ownVariable(value, at);
  return (
    held !== undefined &&
    ts.isVariableDeclaration(held) &&
    ts.isIdentifier(held.name) &&
    held.initializer !== undefined &&
    (ts.getCombinedNodeFlags(held) & ts.NodeFlags.Const) !== 0 &&
    isFresh(bare(held.initializer), at)
  );
}

/** Whether evaluating `node` makes a value nothing else holds. */
function isFresh(node: Readonly<TS.Expression>, at: EffectScope): boolean {
  if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node))
    return true;
  if (ts.isNewExpression(node))
    return globalOf(node.expression, at) !== undefined;
  return ts.isCallExpression(node) && answersFresh(node, at);
}

/** Whether a call answers with a value nothing else holds. */
function answersFresh(
  call: Readonly<TS.CallExpression>,
  at: EffectScope,
): boolean {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee)) return isLibrary(callee, at);
  const name = callee.name.text;
  if (isLibrary(callee.expression, at)) return true;
  return COPIES.has(name) || (isChanger(name) && isOwn(callee.expression, at));
}

/** A global or an import of a Node module: its functions answer with new values. */
const isLibrary = (node: Node, at: EffectScope): boolean =>
  globalOf(node, at) !== undefined ||
  importedFrom(node, at)?.facts.kind === "builtin";
