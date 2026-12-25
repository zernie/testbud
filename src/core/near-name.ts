/**
 * Is a bare file name that exists nowhere a NEAR MISS of one that does? The
 * judgment behind a bare-name reference (`validate-migration.js` in prose):
 * such a span names a KIND of file far more often than a file (`biome.json`
 * in a list of what a repository may carry), so it is reported only when the
 * tree holds a file it plausibly meant — the same stem under another extension
 * of the same family (`validate-migration.ts` for `.js`: rewritten), or a name
 * one edit away (`REAMDE.md` → `README.md`: a typo). Pure, node-free,
 * harness-agnostic.
 *
 * The family matters: `ruff.toml` and `ruff.md`, `setup.cfg` and `setup.sh`
 * share a stem and are different things (measured on this repository: a skill
 * listing the config files a target repository may carry drew three such
 * findings, all wrong).
 *
 * TODO(#675): the typo branch counts one insertion, deletion, substitution or
 * swap of two neighbours over the whole name; a rename to another word
 * (`run.sh` → `start.sh`) is out of its reach, and a stem shorter than six
 * characters never takes it (`a.ts` is one edit from too much).
 */
import { editDistance } from "./edit-distance.js";

/**
 * Extensions one file is rewritten between: JavaScript and TypeScript, the
 * two YAML spellings, Markdown and MDX. An extension outside every family is
 * its own.
 */
const FAMILIES: readonly (readonly string[])[] = [
  ["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"],
  ["yml", "yaml"],
  ["md", "mdx", "markdown"],
  ["json", "jsonc", "json5"],
  ["py", "pyi"],
  ["sh", "bash", "zsh"],
  ["html", "htm"],
  ["css", "scss", "sass"],
  ["jpg", "jpeg"],
];

/** The family of an extension: its group in {@link FAMILIES}, else itself alone. */
const familyOf = (ext: string): readonly string[] =>
  FAMILIES.find((f) => f.includes(ext)) ?? [ext];

/** Stems shorter than this take the extension branch only. */
const MIN_TYPO_STEM = 6;

/** The last segment of a path. */
const baseName = (path: string): string =>
  path.slice(path.lastIndexOf("/") + 1);

/** A name's stem and extension, split at its last dot. */
function split(name: string): { readonly stem: string; readonly ext: string } {
  const dot = name.lastIndexOf(".");
  return dot > 0
    ? { stem: name.slice(0, dot), ext: name.slice(dot + 1).toLowerCase() }
    : { stem: name, ext: "" };
}

/** Whether `other` is `name` under another extension of the same family. */
function sameStemAndFamily(name: string, other: string): boolean {
  const a = split(name);
  const b = split(other);
  return other !== name && a.stem === b.stem && familyOf(a.ext).includes(b.ext);
}

/** Whether `a` and `b`, equally long, differ only by one swap of neighbours. */
function isNeighbourSwap(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const diffs = Array.from(a).flatMap((c, i) => (c === b[i] ? [] : [i]));
  const [i = -1, j = -1] = diffs;
  return diffs.length === 2 && j === i + 1 && a[i] === b[j] && a[j] === b[i];
}

/**
 * Whether two different names are one edit apart: one Levenshtein edit
 * (`./edit-distance.ts`), or a swap of neighbours, which Levenshtein counts
 * as two and a typist makes as one.
 */
export const withinOneEdit = (a: string, b: string): boolean =>
  a !== b && (editDistance(a, b) === 1 || isNeighbourSwap(a, b));

/** Whether `other` is what `name` plausibly meant (see the module header). */
function isNear(name: string, other: string): boolean {
  return (
    sameStemAndFamily(name, other) ||
    (split(name).stem.length >= MIN_TYPO_STEM && withinOneEdit(name, other))
  );
}

/** What a bare name is against the tree: there, a near miss of one path, or neither. */
export type NameMatch =
  | { readonly kind: "present" }
  | { readonly kind: "near"; readonly similar: string }
  | { readonly kind: "unrelated" };

/**
 * `name` against the tree: `present` when some path of `every` (the whole
 * tree, what the user excluded from checks included) has exactly that name,
 * else `near` with the first path of `visible` whose name it plausibly meant,
 * else `unrelated`.
 */
export function nameMatch(
  name: string,
  tree: {
    readonly every: readonly string[];
    readonly visible: readonly string[];
  },
): NameMatch {
  if (tree.every.some((p) => baseName(p) === name)) return { kind: "present" };
  const near = tree.visible
    .map((p) => ({ path: p, name: baseName(p) }))
    .find((n) => isNear(name, n.name));
  return near === undefined
    ? { kind: "unrelated" }
    : { kind: "near", similar: near.path };
}
