/**
 * One list out of the same list read under several harnesses.
 *
 * Two entries are the same when they are about the same file and say the same
 * thing, so a folder one harness links to another's, or a skill a tool copied
 * into both, is one entry held by both (`./same-file.ts`). Every rule
 * here reads the whole group at once and picks by a total order, never by
 * which harness came first, so the result does not depend on how many
 * harnesses there are or in what order they were read.
 */
import {
  filter,
  flatMap,
  groupBy,
  isObjectType,
  map,
  pipe,
  sortBy,
  values,
} from "remeda";

import type { NonEmpty } from "./core/harness-evidence.js";
import type { Held } from "./core/held.js";
import type { RealFiles } from "./same-file.js";

/** Something one harness's scan produced. */
export interface FromHarness<T> {
  readonly harness: string;
  readonly item: T;
}

/** The same entry, once per harness that has it. */
export type Group<T> = NonEmpty<FromHarness<T>>;

/** How entries of one list are told apart, and which reading of one wins. */
export interface ListRule<T> {
  /** The files the entry is about, as its scan spells them. */
  readonly files: (item: T) => readonly string[];
  /**
   * Which entry of each file, in the order of `files`, for an item about more
   * than one. Default: the item's own `id`.
   */
  readonly ids?: (item: T) => readonly (string | undefined)[];
  /** What it says about them, its verdict included. */
  readonly about: (item: T) => readonly (string | number | null | undefined)[];
  /** How bad a reading is, for an entry two harnesses judge differently. */
  readonly rank?: (item: T) => number;
}

/** The entry of a shared file an item is about: every row tells them apart by it. */
const ownId = (item: unknown): unknown =>
  isObjectType(item) && "id" in item ? item.id : undefined;

/** What `rule` identifies an entry by: its real files and what it says. */
export function identityOf<T>(
  { real }: RealFiles,
  rule: ListRule<T>,
): (item: T) => string {
  return (item) => {
    const ids = rule.ids?.(item) ?? [ownId(item)];
    const places = rule
      .files(item)
      .map((file, at) => JSON.stringify([real(file), ids[at]]));
    return JSON.stringify([sortBy(places, (p) => p), rule.about(item)]);
  };
}

/** Each entry of one harness, its nth repeat told apart from the first. */
function numbered<T>(
  { harness, item: items }: FromHarness<readonly T[]>,
  identity: (item: T) => string,
): readonly (FromHarness<T> & { readonly id: string })[] {
  return pipe(
    items.map((item, at) => ({ harness, item, at, id: identity(item) })),
    groupBy((e) => e.id),
    values(),
    flatMap((repeats) =>
      repeats.map((e, nth) => ({ ...e, id: `${e.id}#${String(nth)}` })),
    ),
    sortBy((e) => e.at),
  );
}

/**
 * The lists' entries grouped by identity, in order of first appearance. A
 * list that names one thing twice keeps both: the nth in one harness is the
 * nth in another.
 */
export function sameItems<T>(
  lists: readonly FromHarness<readonly T[]>[],
  identity: (item: T) => string,
): readonly Group<T>[] {
  return pipe(
    lists.flatMap((l) => numbered(l, identity)),
    groupBy((e) => e.id),
    values(),
  );
}

/** The harnesses of a group, each once, in name order. */
export function namesOf(
  group: NonEmpty<Pick<FromHarness<unknown>, "harness">>,
): NonEmpty<string> {
  const [first, ...rest] = pipe(
    group,
    map((e) => e.harness),
    sortBy((name) => name),
  );
  return [first, ...filter(rest, (n, i) => n !== [first, ...rest][i])];
}

/**
 * The one reading of a group to show: the worst, then the one that names the
 * real file, then the first by text. A total order, so any two groupings of
 * the same readings pick the same one.
 */
export function chosenOf<T>(
  files: RealFiles,
  rule: ListRule<T>,
  items: NonEmpty<T>,
): T {
  const [chosen] = sortBy(
    items,
    (i) => -(rule.rank?.(i) ?? 0),
    (i) => rule.files(i).filter(files.linked).length,
    (i) => JSON.stringify(i),
  );
  return chosen;
}

/** The merged list: each entry once, with the harnesses it holds for. */
export function mergeList<T extends object>(
  files: RealFiles,
  lists: readonly FromHarness<readonly T[]>[],
  rule: ListRule<T>,
): readonly Held<T>[] {
  return sameItems(lists, identityOf(files, rule)).map((group) => ({
    ...chosenOf(
      files,
      rule,
      map(group, (e) => e.item),
    ),
    harnesses: namesOf(group),
  }));
}
