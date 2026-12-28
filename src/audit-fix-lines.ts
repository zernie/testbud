/**
 * One "Fix first" slot as the lines the first screen prints: the numbered
 * problem and the edit, each wrapped to the screen's width, then one line
 * saying where the fix is: the file and line of its finding and the units it
 * names on the left, the id of the rule that found it flush right. A slot
 * whose finding carries no place or rule prints none (`audit-fix-source.ts`).
 *
 * Pure: a slot in, plain text out, the secondary lines muted through `paint`.
 */
import type { FixSlot } from "./audit-fix-first.js";
import type { SourceLocation } from "./core/matcher-location.js";
import type { Paint } from "./term-render.js";

/** The screen's width: the title's grade sits at its right, the rule spans it. */
export const WIDTH = 64;

/** How many of a fix's units are named before the rest are counted. */
const NAMES_SHOWN = 2;

/** `a, b, +7 more`: the first names, then how many are left. */
function namesShown(names: readonly string[]): string {
  const rest = names.length - NAMES_SHOWN;
  const more = rest > 0 ? [`+${String(rest)} more`] : [];
  return [...names.slice(0, NAMES_SHOWN), ...more].join(", ");
}

/**
 * `text` as lines of at most `width`: the first after `first`, the rest
 * after `rest` (both plain text, so their length is their width). A word
 * longer than a line keeps a line of its own rather than being cut.
 */
export function wrapped(
  text: string,
  {
    first,
    rest,
    width = WIDTH,
  }: {
    readonly first: string;
    readonly rest: string;
    readonly width?: number;
  },
): readonly string[] {
  return text.split(" ").reduce<readonly string[]>((lines, word) => {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width)
      return [...lines.slice(0, -1), `${last} ${word}`];
    return [...lines, `${lines.length === 0 ? first : rest}${word}`];
  }, []);
}

/** The first line after `first`, the rest under where its text starts. */
const hanging = (first: string) => ({ first, rest: " ".repeat(first.length) });

/** `path:line`, or the path alone when the line is not known. */
function placeOf(at: SourceLocation): string {
  return at.line.kind === "line"
    ? `${at.path}:${String(at.line.line)}`
    : at.path;
}

/** What a slot names besides its words: its place (none or one) and the rule that found it. */
function whereOf(s: FixSlot): {
  readonly place: readonly string[];
  readonly rule: string | null;
} {
  switch (s.source.kind) {
    case "words":
      return { place: [], rule: null };
    case "finding":
      return {
        place: s.source.at === null ? [] : [placeOf(s.source.at)],
        rule: s.source.rule.kind === "rule" ? s.source.rule.id : null,
      };
  }
}

/** `left …… right`, the right part flush with the screen's edge, on its own line when it does not fit. */
function flushRight(left: string, right: string | null): readonly string[] {
  if (right === null) return left === "" ? [] : [left];
  const gap = WIDTH - left.length - right.length;
  return gap < 3
    ? [left, right.padStart(WIDTH)]
    : [`${left}${" ".repeat(gap)}${right}`];
}

/**
 * The line under a fix that says where it is: its place and the units it
 * names on the left, the rule id flush with the screen's edge.
 */
function whereLines(
  s: FixSlot,
  names: readonly string[],
  paint: Paint,
): readonly string[] {
  const { place, rule } = whereOf(s);
  const said = [
    ...place,
    ...(names.length === 0 ? [] : [namesShown(names)]),
  ].join(" · ");
  return flushRight(said === "" ? "" : `     ${said}`, rule).map((l) =>
    paint("muted", l),
  );
}

/** One fix as numbered lines: the problem, the edit, where it is. */
export function slotLines(
  s: FixSlot,
  i: number,
  paint: Paint,
): readonly string[] {
  const { problem, edit, names } = s.brief;
  const number = `  ${String(i + 1)}. `;
  const arrow = "     → ";
  const editLines = (edit === null ? [] : wrapped(edit, hanging(arrow))).map(
    (l, j) =>
      j === 0 ? `     ${paint("fix", "→")} ${l.slice(arrow.length)}` : l,
  );
  return [
    ...wrapped(problem, hanging(number)),
    ...editLines,
    ...whereLines(s, names, paint),
  ];
}
