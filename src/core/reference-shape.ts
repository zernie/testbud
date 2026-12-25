/**
 * Is this markdown reference a PATH into the repository at all? The first half
 * of the dead-reference detector (`./instruction-references.ts` resolves what
 * this keeps). Pure, node-free, harness-agnostic.
 *
 * The candidates come from the PARSE (`proseRefs` in `./markdown.ts`): a link
 * or image destination, or a code span standing in prose. What this module
 * decides is the token's SHAPE, which is not a structured language — a code
 * span is free text the author typed, and a path, a MIME type, a git branch, a
 * method call and a placeholder all look alike. So it is a list of named
 * shapes, each with the reason it is not a reference, and every one has a
 * fixture that stays silent (`./reference-shape.test.ts`).
 *
 * 🔴 PRECISION OVER RECALL, and the history is why. `doc-refs` checked builder
 * calls in fenced code and found 0 true positives over 2 582 markdown files: a
 * fence in prose is a drawing of config. The same holds for a code span that
 * only LOOKS like a path. Measured on this repository's own instruction files
 * and skills: of 22 slash-less code spans with a file extension that resolved
 * nowhere, 21 named a KIND of file (`.spec.ts`, `biome.json`, `ruff.toml` in a
 * list of what a target repository might carry), one a real missing file. So
 * a code span is a candidate only when it has a directory part: `a/b.md` with
 * a known extension, or `a/b/` ending in a slash. An extensionless span
 * without the slash (`origin/main`, `tools/list`, `application/json`) is never
 * one: a branch, an RPC method and a MIME type are that shape too. And every
 * code span is gated ({@link ReferenceGate}): a shipped skill describes the
 * repository it is USED in (`repro/studies.json` of the paper being written),
 * so a span into a directory this repository does not have is not reported.
 *
 * Three more shapes are read, each with its own gate: a ROOT-ANCHORED code
 * span (`/src/a.ts`), a BARE file name (`validate-migration.js`), and a code
 * span the prose names as an EXAMPLE, read only when its whole directory
 * exists. Paths in a fenced tree drawing are `./tree-drawing.ts`'s.
 */

import { proseCue, type ProseContext } from "./prose-cues.js";

/** How the reference is written in the markdown: a link/image destination, or a code span. */
export type WrittenAs = "link" | "code";

/**
 * What kind of reference a candidate is, carried into the finding: a link, a
 * code span with a directory part, a code span anchored at the root
 * (`/src/a.ts`), a bare file name (`a.ts`), or a path a tree drawing names.
 */
export type ReferenceVia = WrittenAs | "root-anchored" | "bare-name" | "tree";

/**
 * When a candidate is judged at all, as the lookup reads it:
 *
 * - `none`: always (a link is the author's explicit pointer);
 * - `directory`: only when its whole parent directory exists from some base
 *   (a path in a tree drawing, a span named as an example);
 * - `source`: as the source decides: the whole parent for a file shipped into
 *   other repositories (a skill), the first segment for an instruction file
 *   of this repository;
 * - `root`: only when its first segment is a top-level entry, from the root;
 * - `name`: a bare file name, only as a near miss of a file that exists.
 */
export type ReferenceGate = "none" | "directory" | "source" | "root" | "name";

/** A token this module keeps: a repo-relative-looking path to resolve. */
export interface ReferenceCandidate {
  /** The reference exactly as written (the link destination, the span's text). */
  readonly token: string;
  /** The path to resolve: the token minus `./`, an anchor, a query, a `:line` suffix. */
  readonly path: string;
  readonly via: ReferenceVia;
  readonly gate: ReferenceGate;
}

/**
 * Extensions a file reference ends in. A slash-less code span is a candidate
 * only with one of these, because a dotted identifier is the same shape:
 * `console.log`, `process.env.X`, `foo.bar` and `e.g` all end in something
 * that would read as an extension. `log` is left out for that reason.
 */
const KNOWN_EXTENSIONS: ReadonlySet<string> = new Set([
  ...[
    "md",
    "mdx",
    "markdown",
    "txt",
    "rst",
    "adoc",
    "tex",
    "bib",
    "cls",
    "sty",
  ],
  ...["json", "jsonc", "json5", "jsonl", "yaml", "yml", "toml", "ini", "cfg"],
  ...["conf", "xml", "csv", "tsv", "lock", "env", "properties", "plist"],
  ...["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "vue", "svelte"],
  ...["py", "pyi", "ipynb", "rb", "go", "rs", "java", "kt", "kts", "scala"],
  ...["c", "h", "cc", "cpp", "hpp", "cs", "swift", "m", "php", "lua", "r"],
  ...["sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "sql", "graphql"],
  ...["proto", "tf", "hcl", "nix", "html", "htm", "css", "scss", "sass"],
  ...["svg", "png", "jpg", "jpeg", "gif", "webp", "ico", "pdf", "wasm"],
  ...["gradle", "mk", "cmake", "dockerfile", "patch", "diff", "spec"],
]);

/**
 * Directories a build, a package manager or a tool WRITES. A reference into
 * one names output: absent in a fresh checkout, present after a build, never
 * a broken pointer in the file that mentions it.
 */
export const OUTPUT_DIRS: ReadonlySet<string> = new Set([
  ...["dist", "build", "out", "coverage", "target", "node_modules"],
  ...[".next", ".nuxt", ".turbo", ".cache", ".testbud", ".git"],
  ...["__pycache__", ".venv", "venv", ".pytest_cache", ".mypy_cache"],
]);

/** Placeholder segments: `foo/bar.md` is an example, not a file. */
const PLACEHOLDER_SEGMENT = /^(?:foo|bar|baz|qux)(?:\.[^./]+)?$/i;
/**
 * A metasyntactic word inside a segment: `test_foo.py`, `noFooBar.ts`,
 * `my-baz.md`. `bar` alone is left out (`progress_bar.py`, `nav-bar.tsx`).
 */
const PLACEHOLDER_WORD: ReadonlySet<string> = new Set(["foo", "baz", "qux"]);

/** The words of a segment: split at `_ - .` and at a lower-to-upper case change. */
const wordsOfSegment = (segment: string): readonly string[] =>
  segment
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .toLowerCase()
    .split(/[\s_.-]+/);

/** Whether a segment is, or holds, a metasyntactic placeholder word. */
const isPlaceholderSegment = (segment: string): boolean =>
  PLACEHOLDER_SEGMENT.test(segment) ||
  wordsOfSegment(segment).some((w) => PLACEHOLDER_WORD.has(w));
/**
 * A segment that names a slot for the reader to fill, in the spellings
 * templates use: `ComponentName/`, `MAJOR.MINOR.mdx`, `myplugin.md`,
 * `my-skill/`. A real `WORKSPACES.md` or `README.md` is none of them: the
 * capitals must be version words, the `my`/`your` must lead a generic noun.
 */
const SLOT_NOUN = /^[A-Z][a-z]+Name$/;
const SLOT_OWNED =
  /^(?:my|your)[-_]?(?:plugin|component|skill|feature|app|module)s?$/i;
const VERSION_WORDS: ReadonlySet<string> = new Set(["MAJOR", "MINOR", "PATCH"]);

/** Whether one segment, its extension aside, is a slot (see the patterns above). */
function isSlot(segment: string): boolean {
  const dot = segment.lastIndexOf(".");
  const stem = dot > 0 ? segment.slice(0, dot) : segment;
  const parts = stem.split(".");
  return (
    SLOT_NOUN.test(stem) ||
    SLOT_OWNED.test(stem) ||
    parts.every((p) => VERSION_WORDS.has(p))
  );
}
/**
 * A link destination that is a word standing in for one: `[the docs](link)`
 * in a style guide's good/bad example.
 */
const PLACEHOLDER_LINKS: ReadonlySet<string> = new Set([
  ...["link", "url", "here", "todo", "tbd", "path"],
]);
/** Placeholder text anywhere in the token. */
const PLACEHOLDER_TEXT = /YYYY|NNN|xxx|Xxx|XXX|\.\.\./;
/** `scheme:` — a URL, `mailto:`, `node:fs`, `npm:x`, `C:\`. Not `x.ts:12`. */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;
/**
 * The characters a path in prose is made of. Anything else marks another
 * shape: `+` a MIME type, `()` a call, `=` an assignment, `,` a list, a space
 * a command. Letters of any script, so a file named in another language is a
 * path.
 */
const PATH_CHARS = /^[\p{L}\p{N}_./@-]+$/u;
/**
 * A link may also carry a plain space: CommonMark writes it `[x](<my file.md>)`
 * and the destination arrives decoded. A code span with a space is a command.
 */
const LINK_PATH_CHARS = /^[\p{L}\p{N}_./@ -]+$/u;
/** Whitespace no path of its kind holds: a link any but a plain space, a code span any. */
const BLANK: Readonly<Record<WrittenAs, RegExp>> = {
  link: /[^\S ]/,
  code: /\s/,
};
/** Characters that make a token a pattern, a variable or an escape: never one file. */
const NOT_ONE_FILE = /[*?{}[\]<>$%~\\|]/;
/**
 * Words saying the line's file is MADE, not read: "writes `out/report.json`",
 * "the generated `api.md`". Such a file is absent until something runs.
 */
const PRODUCED_WORDS: ReadonlySet<string> = new Set([
  ...["generate", "generates", "generated", "generating"],
  ...["create", "creates", "created", "creating"],
  ...["write", "writes", "written", "emit", "emits", "emitted"],
  ...["output", "outputs", "produce", "produces", "produced"],
  ...["gitignored", "git-ignored", "autogenerated", "auto-generated"],
  ...["regenerated", "fetched", "downloaded", "materialized", "materialised"],
]);

/** Whether a word of the line is one of {@link PRODUCED_WORDS}. */
const saysProduced = (line: string): boolean =>
  line
    .toLowerCase()
    .split(/[^\p{L}-]+/u)
    .some((w) => PRODUCED_WORDS.has(w));

/** A `:12` or `:12:3` line suffix, as an editor and a stack trace write it. */
const LINE_SUFFIX = /:\d+(?::\d+)?$/;

/**
 * A code span without its pytest node id: `tests/x.py::Class::test` names the
 * file `tests/x.py`. A Rust path (`std::fs`) loses its tail the same way and
 * is then no path shape at all.
 */
function withoutNodeId(token: string, via: WrittenAs): string {
  const cut = via === "code" ? token.indexOf("::") : -1;
  return cut > 0 ? token.slice(0, cut) : token;
}

/** The token minus what is not part of the path: an anchor, a query, a line suffix, a leading `./`. */
function pathPart(token: string, via: WrittenAs): string | null {
  const hash = token.indexOf("#");
  const beforeHash = hash === -1 ? token : token.slice(0, hash);
  // In a code span `path.ts#symbol` is a symbol reference (`refs.ts` owns it);
  // a markdown file's `#heading` is an anchor, and the file is the reference.
  if (via === "code" && hash !== -1 && !/\.mdx?$/i.test(beforeHash))
    return null;
  const query = via === "link" ? beforeHash.indexOf("?") : -1;
  const noQuery = query === -1 ? beforeHash : beforeHash.slice(0, query);
  return noQuery.replace(LINE_SUFFIX, "").replace(/^(?:\.\/)+/, "");
}

/**
 * The token is something other than one relative path: a URL, absolute, a
 * pattern, a variable.
 *
 * TODO(#675): a link to this repository's own hosted file
 * (`https://github.com/<owner>/<repo>/blob/main/docs/x.md`) is a repository
 * path, but no port tells core the repository's remote, so it is skipped as a
 * URL; and a root-relative LINK (`[x](/docs/a.md)`, which GitHub resolves from
 * the root while a docs site reads it as a route) is skipped too.
 */
function isNotARelativePath(token: string, via: WrittenAs): boolean {
  return (
    token === "" ||
    BLANK[via].test(token) ||
    SCHEME.test(token) ||
    token.startsWith("/") ||
    token.startsWith("@")
  );
}

/** The path is a placeholder, a pattern, or not made of path characters. */
function isNotAConcretePath(path: string, via: WrittenAs): boolean {
  if (path === "" || path === "." || path === "..") return true;
  const chars = via === "link" ? LINK_PATH_CHARS : PATH_CHARS;
  if (NOT_ONE_FILE.test(path) || !chars.test(path)) return true;
  if (PLACEHOLDER_TEXT.test(path) || path.includes("path/to/")) return true;
  if (PLACEHOLDER_LINKS.has(path.toLowerCase())) return true;
  return path.split("/").some((s) => isPlaceholderSegment(s) || isSlot(s));
}

/**
 * A `.local` name (`settings.local.json`, `.env.local`, `CLAUDE.local.md`) is,
 * by the convention every tool that reads one follows, a file each person
 * keeps uncommitted.
 */
const LOCAL_ONLY = /\.local(?:\.|$)/;

/** The last segment of a path: its file or directory name. */
const lastSegment = (path: string): string =>
  path.slice(path.lastIndexOf("/") + 1);

/** The path runs through a directory a build or a tool writes, or names a local-only file. */
export function isUnderOutputDir(path: string): boolean {
  return (
    path.split("/").some((s) => OUTPUT_DIRS.has(s)) ||
    LOCAL_ONLY.test(lastSegment(path))
  );
}

/** Whether the last segment ends in a known file extension. */
function hasKnownExtension(path: string): boolean {
  const last = lastSegment(path);
  const dot = last.lastIndexOf(".");
  return dot > 0 && KNOWN_EXTENSIONS.has(last.slice(dot + 1).toLowerCase());
}

/**
 * Whether a path a tree drawing names is a concrete one to check: no
 * placeholder or pattern, not build output, and a directory or a file with a
 * known extension (`Makefile`, `LICENSE` are left out like an extensionless
 * code span).
 */
export function isCheckableTreePath(path: string): boolean {
  return (
    !isNotAConcretePath(path, "code") &&
    !isUnderOutputDir(path) &&
    (path.endsWith("/") || hasKnownExtension(path))
  );
}

/** Whether a code span's path has a directory part (`a/b.md`, `a/b/`). */
const hasDirectoryPart = (path: string): boolean =>
  path.replace(/\/$/, "").includes("/");

/** A code span's shape: a known extension, or a trailing slash. */
const fileOrDirShape = (path: string): boolean =>
  hasKnownExtension(path) || path.endsWith("/");

/**
 * Objects whose property reads like a bare file name: `process.env`,
 * `import.meta.env`, `sys.path`. A name whose first part is one of these is
 * code. Objects that are also common file stems (`state`, `event`, `module`)
 * are left out.
 */
const IDENTIFIER_OBJECTS: ReadonlySet<string> = new Set([
  ...["process", "import", "window", "document", "globalThis", "self"],
  ...["this", "os", "sys"],
]);

/**
 * A bare name that stands for a file the reader picks: `example.ts`,
 * `filename.md`, `my-notes.md`, `your-skill.md`.
 */
const BARE_PLACEHOLDER =
  /^(?:example|sample|file|filename|something|(?:my|your|some)[-_].+)$/i;

/** Whether a slash-less name is code or a placeholder, by the part before its first dot. */
function isNotABareFile(path: string): boolean {
  const first = path.slice(0, path.indexOf("."));
  const stem = path.slice(0, path.lastIndexOf("."));
  return IDENTIFIER_OBJECTS.has(first) || BARE_PLACEHOLDER.test(stem);
}

/**
 * A slash-less code span with a known extension: `validate-migration.js`. A
 * leading dot is a suffix (`.spec.ts`) far more often than a file, and a
 * property of a well-known object (`process.env`) or a placeholder
 * (`example.ts`) is no file.
 */
const isBareName = (path: string): boolean =>
  !path.includes("/") &&
  !path.startsWith(".") &&
  hasKnownExtension(path) &&
  !isNotABareFile(path);

/** A code span with a directory part and a known extension or a trailing slash. */
const isDirectoryPath = (path: string): boolean =>
  hasDirectoryPart(path) && fileOrDirShape(path);

/** How a code span is read, before an example cue changes its gate. */
function codeShape(
  path: string,
  anchored: boolean,
): Pick<ReferenceCandidate, "via" | "gate"> | null {
  if (anchored)
    return isDirectoryPath(path)
      ? { via: "root-anchored", gate: "root" }
      : null;
  if (isBareName(path)) return { via: "bare-name", gate: "name" };
  return isDirectoryPath(path) ? { via: "code", gate: "source" } : null;
}

/**
 * A code span named as an example ("e.g. `tools/release.rb`") is read only
 * when its whole directory exists; a root-anchored or a bare example is not
 * read at all.
 */
function asExample(
  shape: Pick<ReferenceCandidate, "via" | "gate">,
): Pick<ReferenceCandidate, "via" | "gate"> | null {
  return shape.via === "code" ? { ...shape, gate: "directory" } : null;
}

/**
 * The shape a path takes: a link is the author's explicit pointer, so any
 * relative one counts, ungated; a code span is read by {@link codeShape}.
 */
function shapeOf(
  path: string,
  via: WrittenAs,
  flags: { readonly anchored: boolean; readonly example: boolean },
): Pick<ReferenceCandidate, "via" | "gate"> | null {
  if (via === "link") return { via: "link", gate: "none" };
  const shape = codeShape(path, flags.anchored);
  return shape !== null && flags.example ? asExample(shape) : shape;
}

/** Where a reference is written: its source line, and the prose block around it. */
export interface ReferenceSurroundings {
  readonly line: string;
  readonly prose?: ProseContext;
}

/** No prose around the reference: no cue can fire. */
const NO_PROSE: ProseContext = { block: [], before: [], lead: [] };

/**
 * A code span anchored at the root, `/src/a.ts`: read from the root once the
 * lookup has seen its first segment there. `//host` is a URL without a scheme.
 */
const isRootAnchored = (token: string, via: WrittenAs): boolean =>
  via === "code" && token.startsWith("/") && !token.startsWith("//");

/**
 * The candidate a reference makes, or `null` when it is not a path into the
 * repository. `at.line` is the source line it sits on, read for the
 * produced-file cue; `at.prose` is the block around it, read for the cues of
 * `./prose-cues.ts` (an example, a deleted file, one to create).
 */
export function referenceCandidate(
  value: string,
  via: WrittenAs,
  at: ReferenceSurroundings,
): ReferenceCandidate | null {
  const token = value.trim();
  const plain = withoutNodeId(token, via);
  const anchored = isRootAnchored(plain, via);
  const relative = anchored ? plain.slice(1) : plain;
  if (isNotARelativePath(relative, via) || saysProduced(at.line)) return null;
  const cue = proseCue(at.prose ?? NO_PROSE, via);
  const path =
    cue === null || cue === "example" ? concretePath(relative, via) : null;
  if (path === null) return null;
  const shape = shapeOf(path, via, { anchored, example: cue === "example" });
  return shape === null ? null : { token, path, ...shape };
}

/** The path a relative token names, or `null` when it is no concrete path of this repository. */
function concretePath(relative: string, via: WrittenAs): string | null {
  const path = pathPart(relative, via);
  return path === null ||
    isNotAConcretePath(path, via) ||
    isUnderOutputDir(path)
    ? null
    : path;
}
