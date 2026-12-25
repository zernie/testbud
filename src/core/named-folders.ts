/**
 * Which FOLDERS of the repository does the prose around a line name? A path or
 * a command often leans on a folder the text names a sentence earlier ("Rule
 * docs live in `docs/rules/<plugin>/`; copy `lintkit/no-eq.mdx`", "The docs
 * app lives in `apps/docs/`" over a `pnpm run x`), so a reference that fails
 * every usual base is tried once more from those folders. Shared by the
 * dead-path detector (`./instruction-references.ts`) and the dead-command one
 * (`./documented-commands.ts`): one reading of "named nearby", two users.
 * Pure over the markdown parse and the {@link DirListing} port.
 *
 * WHAT COUNTS AS NAMED. A code span or a link destination in PROSE (the parse
 * decides: code, raw HTML and blockquotes are not prose), resolved from the
 * reader's bases to an existing DIRECTORY: the span itself, or the folder of
 * a file it names. A segment written as a slot (`<plugin>`) stands for every
 * folder at that level, and the folder above the slot counts too, since the
 * reference may fill the slot itself (`lintkit/no-eq.mdx` under
 * `docs/rules/<plugin>/<rule>.mdx`).
 *
 * HOW FAR. `paragraph`: the block the line sits in (a paragraph, a list item)
 * and the nearest heading above it. `section`: the nearest heading and every
 * heading above it, each with the prose written under it before the line,
 * which is what a command in a fence leans on (a fence has no paragraph).
 * Both only ever clear a reference: a folder named nearby never makes one
 * dead.
 *
 * TODO(#675): a folder named only by its last segment (`fmt_core`'s
 * `tests/...`, a sibling crate), or two paragraphs away, is not found.
 */
import type { DirListing } from "./instruction-imports.js";
import { htmlBlockTokens, type MarkdownToken } from "./markdown.js";
import { nonProseLines, writtenDestination } from "./prose-refs.js";

/** How far around a line its named folders are read. */
export type NamedScope = "paragraph" | "section";

/** One unit of prose: a heading (with its level) or a block, and what it names. */
interface Unit {
  readonly start: number;
  readonly end: number;
  /** 1–6 for a heading, `0` for a block. */
  readonly level: number;
  readonly names: readonly string[];
}

/** What one inline token names: its code spans and its link destinations. */
function namesOf(inline: Readonly<MarkdownToken>): readonly string[] {
  return (inline.children ?? []).flatMap((c) => {
    if (c.type === "code_inline") return [c.content.trim()];
    const href = c.type === "link_open" ? c.attrGet("href") : null;
    return typeof href === "string" && href !== ""
      ? [writtenDestination(href)]
      : [];
  });
}

/** The heading level an `h1`…`h6` tag stands for. */
const levelOf = (tag: string): number => Number(tag.slice(1)) || 1;

/** The prose units of a parse, in source order. */
function unitsOf(tokens: readonly MarkdownToken[]): readonly Unit[] {
  const skipped = nonProseLines(tokens);
  return tokens.flatMap((t, i) => {
    if (t.type !== "inline" || t.map === null || skipped.has(t.map[0]))
      return [];
    const opener = tokens[i - 1];
    const level = opener?.type === "heading_open" ? levelOf(opener.tag) : 0;
    return [{ start: t.map[0], end: t.map[1], level, names: namesOf(t) }];
  });
}

/** The names the block covering 0-based row `row` makes, and the nearest heading's above it. */
function paragraphNames(
  units: readonly Unit[],
  row: number,
): readonly string[] {
  const own = units.find((u) => u.start <= row && row < u.end);
  const heading = units.filter((u) => u.level > 0 && u.start <= row).at(-1);
  return [...(own?.names ?? []), ...(heading?.names ?? [])];
}

/**
 * The names of the heading chain above row `row`: each open heading with what
 * was written under it while it was the innermost one, the preamble too.
 */
function sectionNames(units: readonly Unit[], row: number): readonly string[] {
  const chain = units
    .filter((u) => u.start <= row)
    .reduce<readonly Unit[]>((open, u) => {
      if (u.level === 0) {
        const top = open.at(-1) ?? { start: 0, end: 0, level: 0, names: [] };
        const rest = open.length === 0 ? [] : open.slice(0, -1);
        return [...rest, { ...top, names: [...top.names, ...u.names] }];
      }
      return [...open.filter((o) => o.level < u.level), u];
    }, []);
  return chain.flatMap((u) => u.names);
}

/**
 * The code spans and links written in prose around each line of `text`, as
 * written: `(line) => names`, the line 1-based.
 */
export function namedNear(
  text: string,
  scope: NamedScope,
): (line: number) => readonly string[] {
  const units = unitsOf(htmlBlockTokens(text));
  const read = scope === "paragraph" ? paragraphNames : sectionNames;
  return (line) => read(units, line - 1);
}

/** A slot segment: `<plugin>`, `<rule>.mdx`. */
const SLOT = /^[^<>]*<[^<>/]+>[^<>]*$/;
/** The characters a named folder is written with, slots included. */
const NAME_CHARS = /^[\p{L}\p{N}_./@<>-]+$/u;

/** A name's path segments, or `null` when it is no relative path (a URL, a command, a pattern). */
function segmentsOf(name: string): readonly string[] | null {
  const path = name.split(/[#?]/)[0] ?? "";
  if (!NAME_CHARS.test(path) || /^[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  const segments = path.split("/").filter((s) => s !== "" && s !== ".");
  return segments.length === 0 ? null : segments;
}

/** `seg` read from `dir`: `..` climbs, `null` when it leaves the repository. */
function step(dir: string, seg: string): string | null {
  if (seg !== "..") return dir === "" ? seg : `${dir}/${seg}`;
  if (dir === "") return null;
  const cut = dir.lastIndexOf("/");
  return cut < 0 ? "" : dir.slice(0, cut);
}

/** Whether `path` is a directory in the listing. */
function isDir(path: string, list: DirListing): boolean {
  const cut = path.lastIndexOf("/");
  const parent = cut < 0 ? "" : path.slice(0, cut);
  const name = path.slice(cut + 1);
  return list(parent).some((e) => e.name === name && e.kind === "dir");
}

/** The directories one segment leads to from `dirs`, and the folders a slot opens. */
function stepAll(
  dirs: readonly string[],
  seg: string,
  list: DirListing,
): { readonly next: readonly string[]; readonly opened: readonly string[] } {
  if (!SLOT.test(seg)) {
    const next = dirs.flatMap((d) => {
      const p = step(d, seg);
      return p !== null && (p === "" || isDir(p, list)) ? [p] : [];
    });
    return { next, opened: [] };
  }
  const children = dirs.flatMap((d) =>
    list(d)
      .filter((e) => e.kind === "dir")
      .map((e) => (d === "" ? e.name : `${d}/${e.name}`)),
  );
  return { next: children, opened: dirs };
}

/** A walk of a name's segments: where it stands, and the folders its slots opened. */
interface Walked {
  readonly dirs: readonly string[];
  readonly opened: readonly string[];
}

/** Every directory `segments` reaches from `base`, the folders above a slot included. */
function reach(
  segments: readonly string[],
  base: string,
  list: DirListing,
): readonly string[] {
  const walked = segments.reduce<Walked>(
    (acc, seg) => {
      const { next, opened } = stepAll(acc.dirs, seg, list);
      return { dirs: next, opened: [...acc.opened, ...opened] };
    },
    { dirs: [base], opened: [] },
  );
  return [...walked.opened, ...walked.dirs];
}

/** Whether a name ends in a file: no trailing slash, and a dot inside its last segment (`a/b.md`, `<rule>.mdx`). */
function namesFile(name: string): boolean {
  const last = name.slice(name.lastIndexOf("/") + 1);
  return !name.endsWith("/") && last.lastIndexOf(".") > 0;
}

/**
 * The existing directories the names stand for, read from each base: the
 * name itself when it is a folder, else the folder of the file it names. The
 * root is left out (every reader tries it already).
 *
 * @param names - code spans and link destinations, as {@link namedNear} gives them.
 * @param bases - the directories a name may be relative to.
 * @param list - the repository's listing.
 */
export function foldersNamed(
  names: readonly string[],
  bases: readonly string[],
  list: DirListing,
): readonly string[] {
  const found = names.flatMap((name) => {
    const segments = segmentsOf(name);
    if (segments === null) return [];
    const rooted = name.startsWith("/");
    const folder = namesFile(name) ? segments.slice(0, -1) : segments;
    return (rooted ? [""] : bases).flatMap((b) => reach(folder, b, list));
  });
  return [...new Set(found)].filter((d) => d !== "");
}

/**
 * The folders the prose around each line of `text` names, read from `at.bases`:
 * {@link namedNear} then {@link foldersNamed}, the markdown parsed once.
 *
 * @param text - the markdown file.
 * @param scope - how far around a line to read.
 * @param at - where its names are read from.
 * @param at.bases - the directories a name may be relative to.
 * @param at.list - the repository's listing.
 */
export function foldersNear(
  text: string,
  scope: NamedScope,
  at: { readonly bases: readonly string[]; readonly list: DirListing },
): (line: number) => readonly string[] {
  const near = namedNear(text, scope);
  return (line) => foldersNamed(near(line), at.bases, at.list);
}
