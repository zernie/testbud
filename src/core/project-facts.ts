/**
 * What each directory of a repository DECLARES a documented command can run
 * against: its `package.json` scripts and package names, its Makefile targets,
 * and whether a Cargo or .NET project file is there. A model, read by the
 * command-resolves detector (`./command-resolves.ts`); nothing here runs make,
 * npm or any code of the repository. Pure over the {@link ProjectReader} port
 * the scan hands in, and each directory is read once.
 */
import * as Schema from "effect/Schema";
import { uniqueBy } from "remeda";

import type { DirListing } from "./instruction-imports.js";
import { ancestors } from "./kept-out.js";
import { wordsOf } from "./markdown.js";
import { packageScriptsOf, type PackageScripts } from "./package-scripts.js";

/** What the facts are read through: repo-relative paths, `""` is the root. */
export interface ProjectReader {
  readonly list: DirListing;
  /** A file's text, or `undefined` when it is not a readable file. */
  readonly read: (path: string) => string | undefined;
}

/**
 * The targets a Makefile declares. `unknown` when the file is beyond the
 * narrow read below (an `include`, a pattern rule, a computed target name):
 * a target missing from a partial list would be a false finding.
 */
export type MakeTargets =
  | { readonly kind: "no-makefile" }
  | { readonly kind: "unknown"; readonly makefile: string }
  | {
      readonly kind: "known";
      readonly makefile: string;
      readonly targets: readonly string[];
    };

/** What one directory declares. */
export interface DirFacts {
  readonly scripts: PackageScripts;
  /** npm runs `node server.js` for `start` when no `start` script is declared. */
  readonly hasServerJs: boolean;
  /** The package's dependency names and the bins it declares: names a runner may resolve to a bin. */
  readonly packages: readonly string[];
  readonly make: MakeTargets;
  readonly cargoToml: boolean;
  /** A `*.csproj`, `*.fsproj`, `*.vbproj`, `*.sln` or `*.slnx` file is here. */
  readonly dotnetProject: boolean;
}

/** Each directory a detector may ask about, by repo-relative path. */
export type ProjectFacts = Readonly<Record<string, DirFacts>>;

/** The parts of `package.json` whose names a runner can resolve to a bin. */
const PackageNames = Schema.Struct({
  name: Schema.optional(Schema.String),
  bin: Schema.optional(
    Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]),
  ),
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  devDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.Unknown),
  ),
  optionalDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.Unknown),
  ),
  peerDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.Unknown),
  ),
});

const decodeNames = Schema.decodeUnknownOption(PackageNames);

function jsonOf(text: string): unknown {
  try {
    // npm strips a leading byte order mark before it parses.
    return JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text);
  } catch {
    return undefined;
  }
}

/** A scoped package's bin is its name after the scope. */
const unscoped = (name: string): string => name.slice(name.indexOf("/") + 1);

/** Every dependency and bin name `package.json` declares; none when it does not parse. */
function packageNamesOf(text: string | undefined): readonly string[] {
  if (text === undefined) return [];
  const decoded = decodeNames(jsonOf(text));
  if (decoded._tag === "None") return [];
  const pkg = decoded.value;
  const bins =
    typeof pkg.bin === "string"
      ? [unscoped(pkg.name ?? "")]
      : Object.keys(pkg.bin ?? {});
  const deps = [
    pkg.dependencies,
    pkg.devDependencies,
    pkg.optionalDependencies,
    pkg.peerDependencies,
  ].flatMap((d) => Object.keys(d ?? {}));
  return [...bins, ...deps, ...deps.map(unscoped)].filter((n) => n !== "");
}

/** The names make looks for, in the order GNU make tries them. */
const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"];

/** A directive line that pulls in rules this read cannot see. */
const INCLUDES: ReadonlySet<string> = new Set([
  "include",
  "-include",
  "sinclude",
]);

/**
 * Whether the line is a variable assignment rather than a rule: an `=` before
 * its first `:` (`A = b:c`, `A ?= x`), or `:=`/`::=` at it.
 */
function isAssignment(line: string, colon: number): boolean {
  const equals = line.indexOf("=");
  if (equals !== -1 && equals < colon) return true;
  const after = line.slice(colon + 1);
  return after.startsWith("=") || after.startsWith(":=");
}

/**
 * A rule line's target names, `[]` for any other line, or `null` when the
 * line makes the target set unknowable: an `include`, a pattern rule (`%`) or
 * a computed name (`$(...)`). A recipe line starts with a tab.
 */
function ruleTargets(line: string): readonly string[] | null {
  if (line.startsWith("\t") || line.trimStart().startsWith("#")) return [];
  if (INCLUDES.has(wordsOf(line)[0] ?? "")) return null;
  const colon = line.indexOf(":");
  if (colon === -1 || isAssignment(line, colon)) return [];
  const names = wordsOf(line.slice(0, colon));
  return names.some((n) => n.includes("%") || n.includes("$")) ? null : names;
}

/**
 * The targets of a Makefile, by a NARROW read of its `name:` rule lines.
 * TODO(#383): a real make parser (conditionals, `define`, continued target
 * lists, implicit rules that build `foo` from `foo.c`).
 */
export function makeTargetsOf(makefile: string, text: string): MakeTargets {
  const read = text.split("\n").map((l) => ruleTargets(l.trimEnd()));
  if (read.some((t) => t === null)) return { kind: "unknown", makefile };
  const targets = read
    .flatMap((t) => t ?? [])
    .filter((t) => !t.startsWith("."));
  return { kind: "known", makefile, targets: uniqueBy(targets, (t) => t) };
}

/** A file name's extension, lower case, without the dot (`""` for none). */
const extensionOf = (name: string): string =>
  name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";

/** A .NET project or solution file: `*.csproj`, `*.fsproj`, `*.vbproj`, `*.sln`, `*.slnx`. */
const isDotnetProject = (name: string): boolean => {
  const ext = extensionOf(name);
  return (
    ext === "sln" || ext === "slnx" || (ext.length > 4 && ext.endsWith("proj"))
  );
};

const fileIn = (dir: string, name: string): string =>
  dir === "" ? name : `${dir}/${name}`;

/** The targets of the Makefile make would read in `dir`. */
function makeIn(
  reader: ProjectReader,
  dir: string,
  names: ReadonlySet<string>,
): MakeTargets {
  const makefile = MAKEFILES.find((m) => names.has(m));
  if (makefile === undefined) return { kind: "no-makefile" };
  const text = reader.read(fileIn(dir, makefile));
  return text === undefined
    ? { kind: "unknown", makefile: fileIn(dir, makefile) }
    : makeTargetsOf(fileIn(dir, makefile), text);
}

/** What one directory declares, read through `reader`. */
function dirFactsOf(reader: ProjectReader, dir: string): DirFacts {
  const names = new Set(
    reader
      .list(dir)
      .filter((e) => e.kind === "file")
      .map((e) => e.name),
  );
  const pkgText = names.has("package.json")
    ? reader.read(fileIn(dir, "package.json"))
    : undefined;
  return {
    scripts: packageScriptsOf(
      pkgText === undefined
        ? { kind: "missing" }
        : { kind: "text", text: pkgText },
    ),
    hasServerJs: names.has("server.js"),
    packages: packageNamesOf(pkgText),
    make: makeIn(reader, dir, names),
    cargoToml: names.has("Cargo.toml"),
    dotnetProject: [...names].some(isDotnetProject),
  };
}

/** `dir` and every directory above it, nearest first, ending with the root. */
export const dirChain = (dir: string): readonly string[] =>
  dir === "" ? [""] : [dir, ...ancestors(dir)];

/**
 * The facts of every directory in `dirs` and every directory above them, each
 * read once.
 *
 * @param reader - the repository, read through the scan's view.
 * @param dirs - repo-relative directories a command may run from.
 */
export function projectFactsOf(
  reader: ProjectReader,
  dirs: readonly string[],
): ProjectFacts {
  const all = uniqueBy(dirs.flatMap(dirChain), (d) => d);
  return Object.fromEntries(all.map((d) => [d, dirFactsOf(reader, d)]));
}
