/**
 * OpenCode's instruction chain — EXPERIMENTAL, like the rest of this adapter.
 *
 * Two sources, read on 2026-12-24 from the published `opencode-ai` 1.19.6 and
 * from opencode.ai/docs/instructions:
 *
 *  - ONE family of root files: the first name of `AGENTS.md`, `CLAUDE.md`,
 *    `CONTEXT.md` that is there. A later name is not read beside it.
 *  - `instructions` of every config file, together: paths, globs and URLs, in
 *    the order the files are merged.
 *
 * A glob is reported and never expanded: the weight then says "plus N
 * pattern(s) not weighed" rather than printing a number that misses them.
 */
import type {
  ConfigFile,
  InstructionChain,
  LoadedInstruction,
  NamedImport,
  UnloadedInstruction,
} from "../../entries/harness/kit.js";
import {
  isRepoRootedImport,
  resolveImportPath,
} from "../../core/instruction-chain.js";

type Files = Readonly<Partial<Record<string, string>>>;

/** What the layout supplies, so this module names no path of its own. */
export interface OpencodeChainInput {
  /** The names of the root file, the one read first in front. */
  readonly rootFiles: readonly string[];
  /** The config files, highest precedence first, as a layout lists them. */
  readonly settings: readonly ConfigFile[];
}

/** One `instructions` entry, and the file it is written in. */
interface Declared {
  readonly entry: string;
  readonly from: string;
  readonly line: number;
}

/** A value the domain would have to WALK or fetch, rather than look up. */
const isPattern = (value: string): boolean =>
  /[*?[\]{}]/.test(value) || value.includes("://");

/** The `instructions` strings of one config file; none when it does not parse. */
function entriesIn(text: string, { codec }: ConfigFile): readonly string[] {
  try {
    const raw = codec.parse(text).instructions;
    return Array.isArray(raw)
      ? raw.filter((e): e is string => typeof e === "string" && e !== "")
      : [];
  } catch {
    return [];
  }
}

/**
 * The line an entry is written on: the first holding it as a JSON string, else
 * the first holding it at all. A codec keeps no positions, so it is found in
 * the text.
 */
function lineOf(text: string, entry: string): number {
  const quoted = JSON.stringify(entry);
  const needle = text.includes(quoted) ? quoted : entry;
  return Math.max(1, text.split("\n").findIndex((l) => l.includes(needle)) + 1);
}

function declaredIn(files: Files, file: ConfigFile): readonly Declared[] {
  const text = files[file.path];
  if (text === undefined) return [];
  return entriesIn(text, file).map((entry) => ({
    entry,
    from: file.path,
    line: lineOf(text, entry),
  }));
}

/** The first root file there is, and the others it is read instead of. */
function rootFamily(
  files: Files,
  names: readonly string[],
): Pick<InstructionChain, "loaded" | "unloaded"> {
  const [first, ...rest] = names
    .filter((name) => files[name] !== undefined)
    .map((path): LoadedInstruction => ({ path, role: "root", scope: "repo" }));
  if (first === undefined) return { loaded: [], unloaded: [] };
  const unloaded = rest.map(
    (file): UnloadedInstruction => ({
      ...file,
      reason: { kind: "replaced", by: first.path },
    }),
  );
  return { loaded: [first], unloaded };
}

/**
 * The entry as an import. The token is the string itself, since OpenCode names
 * a path with no prefix; the path is that string made canonical, as the keys
 * of the file map are.
 */
const importOf = ({ entry, from, line }: Declared): NamedImport => ({
  path: resolveImportPath("", entry),
  token: entry,
  from,
  fromScope: "repo",
  line,
});

export function opencodeInstructionChain(
  files: Files,
  { rootFiles, settings }: OpencodeChainInput,
): InstructionChain {
  // Merged lowest precedence first, so that is the order the entries load in.
  const declared = [...settings]
    .reverse()
    .flatMap((file) => declaredIn(files, file));
  const root = rootFamily(files, rootFiles);
  // Judged on the entry AS WRITTEN: made canonical, `/outside/guide.md` loses
  // its slash and would pass for a file of the repository.
  const imports = declared
    .filter(({ entry }) => !isPattern(entry) && isRepoRootedImport(entry))
    .map(importOf);
  const imported = imports
    .filter(({ path }) => files[path] !== undefined)
    .filter(({ path }, i, all) => all.findIndex((o) => o.path === path) === i)
    .filter(({ path }) => root.loaded.every((l) => l.path !== path))
    .map(
      ({ path, from, token }): LoadedInstruction => ({
        path,
        role: "import",
        scope: "repo",
        via: { from, token },
      }),
    );
  return {
    loaded: [...root.loaded, ...imported],
    // A file `instructions` names is loaded after all, whatever its name.
    unloaded: root.unloaded.filter((u) =>
      imported.every((l) => l.path !== u.path),
    ),
    imports,
    patterns: declared
      .filter(({ entry }) => isPattern(entry))
      .map(({ entry, from }) => ({ pattern: entry, from })),
    redirects: [],
  };
}
