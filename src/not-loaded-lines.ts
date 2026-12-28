/**
 * The entries no harness loads, in words for a terminal: one line per reason,
 * so forty documents in one folder are one line and not forty.
 */
import { groupBy, map, take, values } from "remeda";

import { WIDTH, wrapped } from "./audit-fix-lines.js";
import { labelOf, type NotLoadedSurface } from "./core/read-surface.js";

type Said = Pick<NotLoadedSurface, "surface" | "entry" | "why">;

/** How many entries a line names before it only counts them. */
const NAMED = 3;

const nameOf = ({ entry }: Said): string => labelOf({ key: entry.path, entry });

/** `agent agents/a.md`, or `5 agents (agents/a.md, … and 2 more)`. */
function which(group: readonly [Said, ...Said[]]): string {
  const [{ surface }, ...others] = group;
  const names = take(map(group, nameOf), NAMED).join(", ");
  if (others.length === 0) return `${surface} ${names}`;
  const more = group.length - NAMED;
  const rest = more > 0 ? ` and ${String(more)} more` : "";
  return `${String(group.length)} ${surface}s (${names}${rest})`;
}

/** The entries by kind and reason. */
const byReason = (left: readonly Said[]) =>
  values(groupBy(left, ({ surface, why }) => `${surface} ${why}`));

/** One line per kind and reason. */
export const notLoadedLines = (left: readonly Said[]): readonly string[] =>
  map(byReason(left), (group) => `  · ${which(group)}: ${group[0].why}`);

/** How many reasons the first screen prints before it only counts them. */
const REASONS = 3;

/** The first screen indents a note by two. */
const UNDER = { first: "  ", rest: "  ", width: WIDTH - 2 };

/**
 * The same for the first screen of `audit`, wrapped to its width: what was left
 * out, then why under it. Without it a grade vanishes and nothing says that the
 * harness never loads the folder it stood on.
 */
export function notLoadedNote(left: readonly Said[]): readonly string[] {
  const groups = byReason(left);
  const more = groups.length - REASONS;
  return [
    ...take(groups, REASONS).flatMap((group) => [
      ...wrapped(`not loaded: ${which(group)}`, { ...UNDER, first: "ℹ " }),
      ...wrapped(group[0].why, UNDER),
    ]),
    ...(more > 0
      ? [`  +${String(more)} more not loaded · run with --verbose`]
      : []),
  ];
}
