/**
 * The paths a fenced TREE DRAWING names — the layout a contributor draws in an
 * instruction file:
 *
 * ```text
 * packages/ui/src/Button/
 * ├── Button.tsx
 * └── index.ts
 * ```
 *
 * names `packages/ui/src/Button/Button.tsx` and `packages/ui/src/Button/index.ts`.
 * The fence comes from the markdown parse (`./markdown.ts`), never a pattern
 * over the document; what this module reads by hand is the drawing inside one
 * fence, line by line: the column each name starts at says whose child it is.
 * Pure, node-free, harness-agnostic.
 *
 * A fence is a drawing when it has no info string (or `text`, `txt`,
 * `plaintext`, `tree`) and draws with tree glyphs (`├ └ │`, or ASCII `|--`,
 * `` `-- ``, `+--`). An indented listing without glyphs is not one: a numbered
 * flow or an outline is the same shape. The drawing's ROOT line (a first
 * entry with children) is joined to every entry below it and is not itself
 * checked: it is as often the repository's own name as a directory in it. An
 * entry that is no name (a list marker such as `2.`, a word with punctuation)
 * names no path, and neither does anything drawn under it: such a fence is a
 * flow or an outline drawn with tree glyphs.
 *
 * Every path is a `directory`-gated candidate: read only when its whole parent
 * exists. The block is illustrative, and not read, when the prose just before
 * it says so (`introducesIllustration`: "Create the following structure:",
 * "for example", "it looks like").
 *
 * TODO(#675): experimental and noisy. A drawing of a layout the reader is to
 * build, with no cue word before it, is read as this repository's; a root
 * line naming the repository itself silences the whole drawing (its children
 * are gated on a directory that does not exist) instead of being read as the
 * root; a name with a space, and a tab-indented drawing, are not parsed.
 */
import { htmlBlockTokens, type MarkdownToken } from "./markdown.js";
import { introducesIllustration, proseWords } from "./prose-cues.js";
import { ignoresFile } from "./prose-refs.js";
import {
  isCheckableTreePath,
  type ReferenceCandidate,
} from "./reference-shape.js";

/** One fence the parse found: its info string, its body, and the prose before it. */
export interface FenceBlock {
  readonly info: string;
  readonly body: string;
  /** 1-based line of the body's first line. */
  readonly start: number;
  /** The prose words of the paragraph or heading right before the fence. */
  readonly before: readonly string[];
}

/** A path a drawing names, with its 1-based line. */
export type TreeCandidate = ReferenceCandidate & { readonly line: number };

/** Info strings a drawing is written under. */
const DRAWING_INFO: ReadonlySet<string> = new Set([
  ...["", "text", "txt", "plaintext", "tree"],
]);

/** Blocks whose last inline token introduces what follows them. */
const INTRODUCING: ReadonlySet<string> = new Set([
  "paragraph_close",
  "heading_close",
]);

/** The prose words of the inline token two steps before `i`, when a paragraph or heading closes right before it. */
function wordsBefore(
  tokens: readonly MarkdownToken[],
  i: number,
): readonly string[] {
  const [inline, closing] = i < 2 ? [] : tokens.slice(i - 2, i);
  if (!INTRODUCING.has(closing?.type ?? "")) return [];
  return (inline?.children ?? [])
    .filter((c) => c.type === "text")
    .flatMap((c) => proseWords(c.content));
}

/** Every fence of `src`, in source order; none when the file opts out. */
export function fenceBlocks(src: string): readonly FenceBlock[] {
  const tokens = htmlBlockTokens(src);
  if (ignoresFile(tokens)) return [];
  return tokens.flatMap((t, i) =>
    t.type === "fence" && t.map !== null
      ? [
          {
            info: t.info.trim().toLowerCase(),
            body: t.content,
            start: t.map[0] + 2,
            before: wordsBefore(tokens, i),
          },
        ]
      : [],
  );
}

/** One name of the drawing: the column it starts at, and the 0-based line in the body. */
interface Entry {
  readonly col: number;
  readonly name: string;
  readonly rest: string;
  readonly offset: number;
}

/** What precedes a name on its line: indentation and tree glyphs, Unicode or ASCII. */
const LEAD = /^[\s│├└─┬┼┌╰╭|`+-]*/u;
/** A tree glyph, or an ASCII branch, anywhere on a line. */
const GLYPH_LINE = /[├└│]|^\s*[|`+]--/u;
/** A name made of path characters only. */
const NAME = /^[\p{L}\p{N}_./@-]+$/u;
/** A list marker: `2.`, `3)`. A step of a flow, never a directory. */
const LIST_MARKER = /^\d+[.)]$/;

/** Whether an entry can be part of a path at all. */
const isName = (e: Entry): boolean =>
  NAME.test(e.name) && !LIST_MARKER.test(e.name);

/** The entry one line of the body holds, if any. */
function entryOf(line: string, offset: number): readonly Entry[] {
  const col = (LEAD.exec(line)?.[0] ?? "").length;
  const [name = "", ...more] = line.slice(col).split(/\s+/);
  return name === "" ? [] : [{ col, name, rest: more.join(" "), offset }];
}

/** The entries of a drawing, or none when the body draws no tree. */
function drawingEntries(body: string): readonly Entry[] {
  const lines = body.split("\n");
  const entries = lines.flatMap(entryOf);
  if (entries.some((e) => /^[/~]/.test(e.name))) return [];
  return lines.some((l) => GLYPH_LINE.test(l)) ? entries : [];
}

/** A drawing's path: the names of its ancestors and its own, `.` and slashes dropped. */
function joinedPath(names: readonly string[], dir: boolean): string {
  const path = names
    .flatMap((n) => n.split("/"))
    .filter((s) => s !== "" && s !== ".")
    .join("/");
  return dir ? `${path}/` : path;
}

/** The walk over the entries: the open ancestors, and the paths so far. */
interface Walk {
  readonly stack: readonly Entry[];
  /** One per entry; `null` when the entry, or one above it, is no name. */
  readonly paths: readonly {
    readonly path: string | null;
    readonly offset: number;
  }[];
}

/** The walk after one entry; `next` is the entry after it, which says whether it has children. */
function step(walk: Walk, e: Entry, next: Entry | undefined): Walk {
  const stack = walk.stack.filter((s) => s.col < e.col);
  const dir = e.name.endsWith("/") || (next !== undefined && next.col > e.col);
  const line = [...stack, e];
  const path = line.every(isName)
    ? joinedPath(
        line.map((s) => s.name),
        dir,
      )
    : null;
  return {
    stack: [...stack, e],
    paths: [...walk.paths, { path, offset: e.offset }],
  };
}

/** Every path a drawing names, its root line left out (see the module header). */
function drawnPaths(
  entries: readonly Entry[],
): readonly { readonly path: string; readonly offset: number }[] {
  const walk = entries.reduce<Walk>((w, e, i) => step(w, e, entries[i + 1]), {
    stack: [],
    paths: [],
  });
  const rooted = (entries.at(1)?.col ?? -1) > (entries.at(0)?.col ?? 0);
  return (rooted ? walk.paths.slice(1) : walk.paths).flatMap((p) =>
    p.path === null ? [] : [{ path: p.path, offset: p.offset }],
  );
}

/** The candidates one fence makes: none unless it is an unannounced drawing. */
export function treeCandidates(block: FenceBlock): readonly TreeCandidate[] {
  if (!DRAWING_INFO.has(block.info) || introducesIllustration(block.before))
    return [];
  return drawnPaths(drawingEntries(block.body))
    .filter((p) => isCheckableTreePath(p.path))
    .map((p) => ({
      token: p.path,
      path: p.path,
      via: "tree",
      gate: "directory",
      line: block.start + p.offset,
    }));
}
