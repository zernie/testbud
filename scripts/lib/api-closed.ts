/**
 * The add-only gate's rule for a CLOSED UNION in an output: a union of string
 * literals a user only reads (`"better" | "worse"`), or of objects told apart
 * by a word (`{ kind: "exited" } | { kind: "signalled" }`), is open when it is
 * added, so a later release can add a word or a kind to it.
 *
 * WHY. `api-breaking.ts` reads a new word as a changed type, and it is one: a
 * reader's exhaustive `switch` stops compiling. The open form (an arm no value
 * can hold, `src/core/future.ts`, on an alias listed in
 * `api-surface/open.json`) makes every reader keep a default from the start.
 * It can only be chosen when the union is new: opening it later breaks readers.
 *
 * WHICH ONES. A union reached GIVEN and never BUILT (the directions of
 * `api-sealed.ts`) with no `~future` arm, standing in a stable member or in a
 * stable alias's own body, that has two or more string literals, or two or more
 * object arms of which one written in place requires a member holding one word
 * (its tag). A union told apart by a boolean is complete, so it is not judged.
 *
 * THE LIST. The `closed` part of `api-surface/unsealed.json` names the ones
 * left closed on purpose (an input the walk cannot see is one, or a set fixed
 * by its nature), each with why. It is exact: an unlisted one and an entry
 * naming no closed union both fail.
 *
 * WHAT IT CANNOT SEE: what `api-sealed.ts` cannot; a union standing in a
 * function's own result or parameter, outside any member; a union of tagged
 * objects whose every arm is a named type (`A | B`), its tags being in those
 * types; a union that is also part of an input.
 */
import ts from "typescript";

import { aliases, isStable, tagsOf } from "./api-breaking.ts";
import { placeOf } from "./api-inline.ts";
import { readUnions, type UnsealedList } from "./api-sealed.ts";

const isWord = (t: ts.TypeNode): boolean =>
  ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal);

const unwrapped = (t: ts.TypeNode): ts.TypeNode =>
  ts.isParenthesizedTypeNode(t) ? unwrapped(t.type) : t;

/** The parts of an arm: those of an intersection, else the arm itself. */
const partsOf = (arm: ts.TypeNode): readonly ts.TypeNode[] =>
  ts.isIntersectionTypeNode(arm) ? arm.types.map(unwrapped) : [arm];

/** A required member holding one word: what tells an object arm from the others. */
const isTag = (m: ts.TypeElement): boolean =>
  ts.isPropertySignature(m) &&
  m.questionToken === undefined &&
  m.type !== undefined &&
  isWord(m.type);

const isTagged = (arm: ts.TypeNode): boolean =>
  partsOf(arm).some((t) => ts.isTypeLiteralNode(t) && t.members.some(isTag));

const isObject = (arm: ts.TypeNode): boolean =>
  partsOf(arm).some(
    (t) => ts.isTypeLiteralNode(t) || ts.isTypeReferenceNode(t),
  );

/** Two or more words, or two or more objects told apart by a word. */
function listsKinds(arms: readonly ts.TypeNode[]): boolean {
  const words = arms.filter(isWord).length > 1;
  return words || (arms.some(isTagged) && arms.filter(isObject).length > 1);
}

/** A list of kinds with no arm standing for the ones to come. */
const isClosed = (u: ts.UnionTypeNode): boolean =>
  !u.types.some((t) => t.getText().includes('"~future"')) &&
  listsKinds(u.types.map(unwrapped));

/** The alias whose body `t` is, or is a part of an intersection in. */
function bodyOf(t: ts.Node): ts.TypeAliasDeclaration | undefined {
  const at = t.parent;
  if (ts.isTypeAliasDeclaration(at)) return at;
  return ts.isParenthesizedTypeNode(at) || ts.isIntersectionTypeNode(at)
    ? bodyOf(at)
    : undefined;
}

/** The name of the stable alias this union is the body of, if it is one. */
function aliasOf(u: ts.UnionTypeNode): string | undefined {
  const at = bodyOf(u);
  if (at === undefined) return undefined;
  const source = u.getSourceFile();
  const name = aliases(source).get(at.name.text) ?? at.name.text;
  return isStable(name, tagsOf(at, source)) ? name : undefined;
}

/** Where a report's closed unions a user only reads stand, each place once, sorted. */
export const closedUnions = (markdown: string): readonly string[] =>
  [
    ...new Set(
      [...readUnions(markdown)]
        .filter(isClosed)
        .flatMap((u) => aliasOf(u) ?? placeOf(u) ?? []),
    ),
  ].sort();

/**
 * One line per problem, the form the CLI prints: a closed union `listed`
 * does not name, and a listed place that holds none.
 */
export function closedProblems(
  reports: ReadonlyMap<string, string>,
  listed: UnsealedList,
): string[] {
  const unlisted = [...reports].flatMap(([file, md]) =>
    closedUnions(md)
      .filter((p) => listed[file]?.[p] === undefined)
      .map(
        (p) =>
          `${file}: ${p} is a closed union testbud hands out, so no word or kind can ever be added to it without a breaking release: give it a named alias with a "~future" arm (src/core/future.ts) listed in api-surface/open.json, or, when a user writes it or these are all there can be, name it under "closed" in api-surface/unsealed.json with its reason`,
      ),
  );
  const stale = Object.entries(listed).flatMap(([file, places]) =>
    Object.keys(places)
      .filter((p) => !closedUnions(reports.get(file) ?? "").includes(p))
      .map(
        (p) =>
          `${file}: ${p} is listed under "closed" in api-surface/unsealed.json, but holds no closed union now: remove it from the list`,
      ),
  );
  return [...unlisted, ...stale];
}
