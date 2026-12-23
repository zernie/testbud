/**
 * The add-only gate's rule for INLINE INPUT OBJECTS: an object a user writes
 * as part of an API input has a NAME, so a later release can add an optional
 * field to it.
 *
 * WHY. `api-breaking.ts` compares a member's type as text, so an optional
 * field added to `lock?: { env?: string[] }` changes the member `lock` and is
 * a breaking release, while the same field added to a named interface
 * (`lock?: EvalLockOptions`) is an added optional member and is not. The first
 * form freezes the object the day it ships, and nobody notices until the
 * field is wanted.
 *
 * WHICH ONES. An inline object type a user WRITES (reached BUILT, the
 * directions of `api-sealed.ts`), in a position the gate cannot see grow.
 * Exempt, because it can grow or never would:
 *   - a declared function's own parameter, a type alias's body, and an arm of
 *     a union in either place: `typesCompatible` judges those member by member;
 *   - a dictionary (`{ [path: string]: string }`): it takes every key already;
 *   - an arm holding the sealing member (`~future`): no one writes one;
 *   - anything under a declaration or member that is not stable: it carries no
 *     promise to break.
 *
 * THE LIST. `api-surface/inline-inputs.json` names the ones left inline, each
 * with why. It is exact (an unlisted object and a stale entry both fail) and
 * only shrinks: an entry the base commit does not list is refused.
 *
 * WHAT IT CANNOT SEE: what `api-sealed.ts` cannot (a type the report does not
 * declare, judged where it is exported; a type no runtime export reaches).
 */
import ts from "typescript";

import {
  aliases,
  declaredName,
  isStable,
  isUnconstructible,
  tagsOf,
} from "./api-breaking.ts";
import { writtenLiterals } from "./api-sealed.ts";

const isDictionary = (t: ts.TypeLiteralNode): boolean =>
  t.members.length > 0 && t.members.every(ts.isIndexSignatureDeclaration);

/** Does the gate judge an object type here member by member (module header)? */
function growable(t: ts.Node): boolean {
  const at = t.parent;
  if (ts.isUnionTypeNode(at)) return growable(at);
  if (ts.isTypeAliasDeclaration(at)) return true;
  // A function type is compared whole, unless it is a lone const's own.
  return (
    ts.isParameter(at) &&
    (!ts.isFunctionTypeNode(at.parent) ||
      ts.isVariableDeclaration(at.parent.parent))
  );
}

/** One step from a node to its declaration: a named member or parameter, else nothing. */
const step = (n: ts.Node, s: ts.SourceFile): readonly string[] =>
  ts.isPropertySignature(n) ||
  ts.isPropertyDeclaration(n) ||
  ts.isMethodSignature(n) ||
  ts.isParameter(n)
    ? [n.name.getText(s)]
    : [];

/** The nodes from the top-level statement down to `n`. */
const ancestry = (n: ts.Node): readonly ts.Node[] =>
  ts.isSourceFile(n.parent) ? [n] : [...ancestry(n.parent), n];

/**
 * `Owner.member.member` of a type inside a declaration's member, or undefined
 * where nothing is promised or the type is in no member.
 */
export function placeOf(t: ts.TypeNode): string | undefined {
  const s = t.getSourceFile();
  const [stmt, ...inner] = ancestry(t);
  const local = stmt && declaredName(stmt as ts.Statement);
  if (!stmt || local === undefined) return undefined;
  const name = aliases(s).get(local) ?? local;
  const promised =
    inner.some((n) => ts.isPropertySignature(n) || ts.isMethodSignature(n)) &&
    isStable(name, tagsOf(stmt, s)) &&
    inner.every((n) =>
      step(n, s).every((member) => isStable(member, tagsOf(n, s))),
    );
  return promised
    ? [name, ...inner.flatMap((n) => step(n, s))].join(".")
    : undefined;
}

/** Where a report's inline input objects stand, each place once, sorted. */
export const inlineInputs = (markdown: string): readonly string[] =>
  [
    ...new Set(
      [...writtenLiterals(markdown)]
        .filter((t) => !isDictionary(t) && !growable(t))
        .filter((t) => !t.members.some(isUnconstructible))
        .flatMap((t) => placeOf(t) ?? []),
    ),
  ].sort();

/** `api-surface/inline-inputs.json`: places left inline, by report file, each with why. */
export type InlineList = Readonly<
  Record<string, Readonly<Record<string, string>>>
>;

const LIST = "api-surface/inline-inputs.json";

/**
 * One line per problem, the form the CLI prints: an inline input object not
 * on the list, an entry nothing asks for now, and an entry `base` (the list at
 * the merge-base, or undefined where it had none) does not hold.
 */
export function inlineProblems(
  reports: ReadonlyMap<string, string>,
  listed: InlineList,
  base: InlineList | undefined,
): string[] {
  const found = new Map([...reports].map(([f, md]) => [f, inlineInputs(md)]));
  const entries = Object.entries(listed).flatMap(([file, places]) =>
    Object.keys(places).map((place) => ({ file, place })),
  );
  return [
    ...[...found].flatMap(([file, places]) =>
      places
        .filter((p) => listed[file]?.[p] === undefined)
        .map(
          (p) =>
            `${file}: ${p} holds an inline object type a user writes, so no optional field can ever be added to it without a breaking release: move it to a named, exported interface`,
        ),
    ),
    ...entries
      .filter(({ file, place }) => !(found.get(file) ?? []).includes(place))
      .map(
        ({ file, place }) =>
          `${file}: ${place} is listed in ${LIST}, but holds no inline input object now: remove it from the list`,
      ),
    ...entries
      .filter(
        ({ file, place }) =>
          base !== undefined && base[file]?.[place] === undefined,
      )
      .map(
        ({ file, place }) =>
          `${file}: ${place} is new in ${LIST}, which only shrinks: give the object a named, exported interface instead`,
      ),
  ];
}
