/**
 * The part of an eval file a lock hashes: its text with the `assert` and
 * `skipIf` of `defineEval({ … })` cut out, since those re-run on a replay.
 * Read by `src/host/eval-tracked.io.ts`; the rest of the lock's tracked
 * inputs is `src/core/eval-tracked.ts`.
 */
import type TS from "typescript";
import { ts } from "./typescript-lazy.js";

/** Hook keys of a `defineEval` argument: they re-run on a replay, so they are not inputs. */
const HOOK_KEYS = new Set(["assert", "skipIf"]);

/**
 * The eval file's text with the `assert` and `skipIf` properties of its
 * `defineEval({ … })` argument cut out. Those re-run against the replayed
 * report, so editing a threshold must not stale the lock; any other edit, a
 * comment included, does. Read with TypeScript's parser, never a pattern.
 */
export function withoutHooks(fileName: string, text: string): string {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const spans = [...hookSpans(sf, sf)].sort((a, b) => b.start - a.start);
  return spans.reduce(
    (out, s) => out.slice(0, s.start) + out.slice(s.end),
    text,
  );
}

interface Span {
  readonly start: number;
  readonly end: number;
}

function hookSpans(
  node: Readonly<TS.Node>,
  sf: Readonly<TS.SourceFile>,
): readonly Span[] {
  const own = isDefineEvalCall(node) ? argumentHooks(node, sf) : [];
  return [...own, ...node.getChildren(sf).flatMap((c) => hookSpans(c, sf))];
}

function isDefineEvalCall(node: Readonly<TS.Node>): node is TS.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
  return ts.isIdentifier(name) && name.text === "defineEval";
}

function argumentHooks(
  call: Readonly<TS.CallExpression>,
  sf: Readonly<TS.SourceFile>,
): readonly Span[] {
  const arg = call.arguments.at(0);
  if (arg === undefined || !ts.isObjectLiteralExpression(arg)) return [];
  return arg.properties
    .filter(isHook)
    .map((p) => ({ start: p.getStart(sf), end: p.getEnd() }));
}

/**
 * Whether a property of a `defineEval` argument is its `targets`, whose values
 * each target's lock hashes for itself.
 */
export const isTargets = (p: Readonly<TS.ObjectLiteralElementLike>): boolean =>
  propertyName(p) === "targets";

/** Whether a property of a `defineEval` argument is a hook a replay runs again. */
export const isHook = (p: Readonly<TS.ObjectLiteralElementLike>): boolean =>
  HOOK_KEYS.has(propertyName(p));

function propertyName(p: Readonly<TS.ObjectLiteralElementLike>): string {
  const name = p.name;
  return name !== undefined &&
    (ts.isIdentifier(name) || ts.isStringLiteral(name))
    ? name.text
    : "";
}
