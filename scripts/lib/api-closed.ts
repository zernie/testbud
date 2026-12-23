/**
 * The add-only gate's rule for a CLOSED WORD LIST in an output: a union of
 * string literals a user only reads (`"better" | "worse"`) is open when it is
 * added, so a later release can add a word to it.
 *
 * WHY. `api-breaking.ts` reads a new word as a changed type, and it is one: a
 * reader's exhaustive `switch` stops compiling. The open form (an arm no value
 * can hold, `src/core/future.ts`, on an alias listed in
 * `api-surface/open.json`) makes every reader keep a default from the start.
 * It can only be chosen when the union is new: opening it later breaks readers.
 *
 * WHICH ONES. A union reached GIVEN and never BUILT (the directions of
 * `api-sealed.ts`) with two or more string literals and no `~future` arm,
 * standing in a stable member or as a stable alias's own body.
 *
 * THE LIST. The `closed` part of `api-surface/unsealed.json` names the ones
 * left closed on purpose (an input the walk cannot see is one, or a set fixed
 * by its nature), each with why. It is exact: an unlisted one and an entry
 * naming no closed union both fail.
 *
 * WHAT IT CANNOT SEE: what `api-sealed.ts` cannot; a union standing in a
 * function's own result or parameter, outside any member; a union of tagged
 * objects without a `~future` arm; a union that is also part of an input.
 */
import ts from "typescript";

import { aliases, isStable, tagsOf } from "./api-breaking.ts";
import { placeOf } from "./api-inline.ts";
import { readUnions, type UnsealedList } from "./api-sealed.ts";

const isWord = (t: ts.TypeNode): boolean =>
  ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal);

/** Two or more words, and no arm standing for the ones to come. */
function isClosedWords(u: ts.UnionTypeNode): boolean {
  const open = u.types.some((t) => t.getText().includes('"~future"'));
  return !open && u.types.filter(isWord).length > 1;
}

/** The name of the stable alias this union is the whole body of, if it is one. */
function aliasOf(u: ts.UnionTypeNode): string | undefined {
  const at = u.parent;
  if (!ts.isTypeAliasDeclaration(at)) return undefined;
  const source = u.getSourceFile();
  const name = aliases(source).get(at.name.text) ?? at.name.text;
  return isStable(name, tagsOf(at, source)) ? name : undefined;
}

/** Where a report's closed word lists a user only reads stand, each place once, sorted. */
export const closedWords = (markdown: string): readonly string[] =>
  [
    ...new Set(
      [...readUnions(markdown)]
        .filter(isClosedWords)
        .flatMap((u) => aliasOf(u) ?? placeOf(u) ?? []),
    ),
  ].sort();

/**
 * One line per problem, the form the CLI prints: a closed word list `listed`
 * does not name, and a listed place that holds none.
 */
export function closedProblems(
  reports: ReadonlyMap<string, string>,
  listed: UnsealedList,
): string[] {
  const unlisted = [...reports].flatMap(([file, md]) =>
    closedWords(md)
      .filter((p) => listed[file]?.[p] === undefined)
      .map(
        (p) =>
          `${file}: ${p} is a closed list of words testbud hands out, so no word can ever be added to it without a breaking release: give it a named alias with a "~future" arm (src/core/future.ts) listed in api-surface/open.json, or, when a user writes it or these are all the words there can be, name it under "closed" in api-surface/unsealed.json with its reason`,
      ),
  );
  const stale = Object.entries(listed).flatMap(([file, places]) =>
    Object.keys(places)
      .filter((p) => !closedWords(reports.get(file) ?? "").includes(p))
      .map(
        (p) =>
          `${file}: ${p} is listed under "closed" in api-surface/unsealed.json, but holds no closed list of words now: remove it from the list`,
      ),
  );
  return [...unlisted, ...stale];
}
