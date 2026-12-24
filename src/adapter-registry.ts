/**
 * Adapter registry — the composition-root list the CLI reads to say which
 * harnesses a repo targets. The library API selects an adapter by import
 * (`testbud/harness/claude-code`); the CLI can't, so it walks this registry and
 * returns ONE answer for every command: {@link resolveHarnessSelection}.
 *
 * Adding a harness = add its `HarnessAdapter` to `ADAPTERS` (and a
 * `testbud/<harness>` export). The order here is the order every list of
 * harnesses is in.
 */
import { existsSync, readdirSync, statSync, type Dirent } from "node:fs";
import { join } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import type { TestableAdapter } from "./core/harness-test-spec.js";
import type { HarnessDeclaration } from "./core/types.js";
import { normalizeSurfaceRoots } from "./core/surface-scopes.js";
import {
  loadableFiles,
  harnessEvidence,
  nonEmpty,
  type EvidenceReader,
  type HarnessEvidence,
  type NonEmpty,
} from "./core/harness-evidence.js";
import {
  harnessSecretFiles,
  type HarnessSecretFiles,
} from "./core/harness-secrets.js";
import { otherToolFiles, type OtherToolFile } from "./core/other-tool.js";
import { excludeSet, excludedBy } from "./exclude.js";
import { UNSUPPORTED_TOOLS } from "./unsupported-tools.js";
import { claudeCodeAdapter } from "./adapters/claude-code/adapter.js";
import { codexAdapter } from "./adapters/codex/adapter.js";

/**
 * The default adapter on its harness-testing arm, for a harness-agnostic test
 * that drives a run without naming a harness.
 */
export const defaultHarnessTestAdapter =
  claudeCodeAdapter satisfies TestableAdapter;

/**
 * The default adapter's own type, so a harness-agnostic spec (an eval arm's
 * `extensions`) is typed by what that harness loads, not by any string.
 */
export type DefaultTestAdapter = typeof defaultHarnessTestAdapter;

/** The harness the library's runners drive when none is named. */
export const defaultAdapter: HarnessAdapter = defaultHarnessTestAdapter;

/**
 * All registered adapters, in the order every selection lists them.
 *
 * 🔴 `as const satisfies`, NOT a `readonly HarnessAdapter[]` ANNOTATION, and the
 * difference is the whole of {@link HarnessName}. An annotation widens
 * `name: "claude-code"` to `string`, so the registry cannot say which names
 * exist and every consumer that needed to know had to write the list out again
 * — which is how `ProbeHarness = "claude-code" | "codex"` and the lint rule's
 * `DEFAULT_NAMES` came to be hand-maintained copies of this array. `satisfies`
 * keeps the literal types while still checking each element against the port.
 */
export const ADAPTERS = [
  claudeCodeAdapter,
  codexAdapter,
] as const satisfies readonly HarnessAdapter[];

/**
 * Every registered harness's login files (HOME-relative), as each adapter's
 * runtime declares them: what the real confiner denies to every confined run.
 * All of them, not the detected harness's: a confined hook of one harness's
 * plugin can read another harness's login just as well. A function, so a
 * module that imports the registry inside an import cycle reads `ADAPTERS`
 * only once it is initialised.
 */
export function registeredHarnessSecrets(): HarnessSecretFiles {
  return harnessSecretFiles(ADAPTERS.map((a) => a.runtime));
}

/**
 * Every registered harness name, derived from {@link ADAPTERS} — `"claude-code"
 * | "codex"` today, and whatever the array holds tomorrow.
 *
 * ⚠️ WHAT THIS DOES NOT CATCH, stated because the type looks stronger than it
 * is: two adapters declaring the SAME name collapse the union silently (a union
 * of duplicates is that one member), so this type would still read
 * `"claude-code" | "codex"` with three adapters registered and two of them
 * called `codex`. `adapter-contract.test.ts` asserts the set size instead —
 * a test, because there is no type-level cardinality to assert against.
 *
 * ⚠️ AND IT IS NOT A CEILING ON COMPARING NAMES. A branded or literal string is
 * still comparable to a string literal in TypeScript (`===` uses comparability,
 * not assignability — measured in the redesign's section 7), so this type cannot
 * make `adapter.name === "codex"` an error. What stops that is the
 * `local/no-harness-names` lint rule; what this type does is remove the REASON
 * to write such a comparison, by letting the one list be the only list.
 */
export type HarnessName = (typeof ADAPTERS)[number]["name"];

/**
 * The harness of a hook line that names none: the strongest `detect` signal,
 * the registry's first on a tie, and {@link defaultAdapter} when nothing
 * matches. Lines testbud writes now name their harness; one installed before
 * that still has to answer, and a hook that refused would lock a session. So
 * this is the one place that picks, and only the hook runtime may call it:
 * everything else asks {@link resolveHarnessSelection}.
 */
export function harnessOfUnnamedHookLine(root: string): HarnessAdapter {
  // The domain owns the filesystem, the adapter owns the question: this
  // predicate is the whole of what an adapter can ask about a repository.
  const exists = (repoRelative: string): boolean =>
    existsSync(join(root, repoRelative));
  const nothing: { adapter: HarnessAdapter; specificity: number } = {
    adapter: defaultAdapter,
    specificity: 0,
  };
  return ADAPTERS.map((adapter) => ({
    adapter,
    specificity: adapter.detect(exists).specificity,
  })).reduce(
    (best, next) => (next.specificity > best.specificity ? next : best),
    nothing,
  ).adapter;
}

/**
 * Short-name aliases accepted anywhere a harness name is supplied (config,
 * `--harness=`). `init` historically uses `"claude"`; the canonical adapter name
 * is `"claude-code"`. Normalizing here keeps selection and the registry in sync.
 */
const HARNESS_ALIASES: Readonly<Record<string, string>> = {
  claude: "claude-code",
};

/** Lower-case, trim, and map a short alias to its canonical adapter name. */
export function normalizeHarnessName(name: string): string {
  const n = name.trim().toLowerCase();
  return HARNESS_ALIASES[n] ?? n;
}

/** Look up a registered adapter by `name` (alias-aware, e.g. `claude`). */
export function getAdapter(
  name: string,
  registered: readonly HarnessAdapter[] = ADAPTERS,
): HarnessAdapter | undefined {
  const canonical = normalizeHarnessName(name);
  return registered.find((a) => a.name === canonical);
}

/**
 * The adapter whose instruction file is `filename` (e.g. `AGENTS.md` → codex,
 * `CLAUDE.md` → claude-code), if any. The per-spec disambiguation signal: a
 * `<file>.spec.ts` compiles a `<file>` instruction file, so the filename names
 * the harness more specifically than config/detect for THAT spec.
 */
export function adapterForInstructionFile(
  filename: string,
): HarnessAdapter | undefined {
  return ADAPTERS.find((a) => a.layout.instructionFile === filename);
}

/** The adapter registered as `name`; throws, naming the known ones, when none is. */
export function adapterNamed(
  name: string,
  registered: readonly HarnessAdapter[] = ADAPTERS,
): HarnessAdapter {
  const adapter = getAdapter(name, registered);
  if (adapter !== undefined) return adapter;
  const known = registered.map((x) => x.name).join(", ");
  throw new Error(`Unknown harness "${name}". Known: ${known}.`);
}

/** Normalize a config `harness` value (string | string[]) to a canonical list. */
export function normalizeHarnessList(
  harness?: string | readonly string[],
): string[] {
  if (harness === undefined) return [];
  const arr = Array.isArray(harness) ? harness : [harness as string];
  return arr.map(normalizeHarnessName).filter(Boolean);
}

import {
  isNeedsChoice,
  selectionOf,
  type DeclaredHarness,
  type HarnessSelection,
  type SelectedHarness,
} from "./harness-selection.js";

export {
  basisByName,
  basisText,
  configured,
  enterDefaults,
  everyReader,
  harnessLine,
  harnessRefusal,
  isNeedsChoice,
  onlyUnsupported,
  unlistedNotes,
  unlistedRefusal,
  unsupportedText,
  withoutRoots,
  type ChosenHarnesses,
  type DeclaredHarness,
  type HarnessBasis,
  type HarnessSelection,
  type NeedsChoice,
  type NeedsChoiceReason,
  type SelectedHarness,
} from "./harness-selection.js";

/**
 * Every FILE under `dir` (repo-relative), sorted, through the exclusion floor
 * (`node_modules`, `.git`, …) — the evidence walk, which only ever looks into a
 * harness's own dot-directories.
 */
function listFilesUnder(root: string, dir: string): readonly string[] {
  const excluded = excludedBy(excludeSet(root, undefined));
  // A link the loader follows (a linked skill folder) is one evidence path when
  // its target exists; it is never walked into, so a cycle cannot loop.
  const entryPaths = (e: Readonly<Dirent>, path: string): readonly string[] => {
    if (e.isSymbolicLink()) return existsSync(join(root, path)) ? [path] : [];
    return e.isDirectory() ? walk(path) : [path];
  };
  const walk = (rel: string): readonly string[] =>
    readdirSync(join(root, rel), { withFileTypes: true })
      .map((e) => ({ e, path: `${rel}/${e.name}` }))
      .filter(({ path }) => !excluded(join(root, path)))
      .flatMap(({ e, path }) => entryPaths(e, path));
  // A repository may hold a plain file where a tool documents a folder.
  return statSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory()
    ? [...walk(dir)].sort((a, b) => a.localeCompare(b))
    : [];
}

/** The disk under `root`, as the questions evidence asks. */
const readerOf = (root: string): EvidenceReader => ({
  exists: (rel) => existsSync(join(root, rel)),
  listFiles: (dir) => listFilesUnder(root, dir),
});

/** What `root`'s own files say about its harness, judged against `registered`. */
export function harnessEvidenceAt(
  root: string,
  registered: readonly HarnessAdapter[] = ADAPTERS,
): HarnessEvidence {
  return harnessEvidence<HarnessAdapter>(registered, readerOf(root));
}

/** The agent files under `root` of tools testbud does not support yet. */
export const unsupportedFilesAt = (root: string): readonly OtherToolFile[] =>
  otherToolFiles(UNSUPPORTED_TOOLS, readerOf(root));

/** The selection `evidence` alone gives, among the registered harnesses. */
export function selectionFromEvidence(
  evidence: HarnessEvidence,
  registered: NonEmpty<HarnessAdapter> = ADAPTERS,
): HarnessSelection {
  return selectionOf(evidence, registered);
}

/** A `.testbudrc.json#harnesses` record, as the config schema parses it. */
type HarnessDeclarations = Readonly<Record<string, HarnessDeclaration>>;

/**
 * The surface roots declared under every key that names `adapter`: an alias and
 * the canonical name are ONE declaration reading the roots of both.
 */
function rootsDeclaredFor(
  adapter: HarnessAdapter,
  declared: HarnessDeclarations,
): readonly string[] {
  const roots = Object.entries(declared)
    .filter(([key]) => normalizeHarnessName(key) === adapter.name)
    .flatMap(([, d]) => normalizeSurfaceRoots(d.roots));
  return [...new Set(roots)];
}

/**
 * Every declared harness with its roots, in REGISTRY order: the config is a
 * record, so the order of its keys says nothing.
 *
 * Throws on an unknown key, with the message an unknown `--harness=` gets. A
 * root sits under the harness whose layout reads it, so there is no order to
 * get wrong and nothing to guess (#240).
 */
export function resolveDeclaredHarnesses(
  declared: HarnessDeclarations = {},
  registered: readonly HarnessAdapter[] = ADAPTERS,
): readonly DeclaredHarness[] {
  const named = new Set(
    Object.keys(declared).map((k) => adapterNamed(k, registered).name),
  );
  return registered
    .filter((a) => named.has(a.name))
    .map((adapter) => ({
      adapter,
      roots: rootsDeclaredFor(adapter, declared),
    }));
}

/** The declared harness NAMES, in declaration order, unresolved. */
export function declaredHarnessNames(
  harnesses?: HarnessDeclarations,
): string[] {
  return normalizeHarnessList(Object.keys(harnesses ?? {}));
}

/** What decides a selection: the repository, the flag, the config. */
export interface HarnessSelectionInput {
  readonly root: string;
  /** `--harness=<name>`; empty is as good as absent. */
  readonly flag?: string;
  /** `.testbudrc.json#harnesses`. */
  readonly declared?: HarnessDeclarations;
}

/** The selection the files under `root` give, with an unsupported tool's named. */
function selectionAt(
  root: string,
  registered: NonEmpty<HarnessAdapter>,
): HarnessSelection {
  const found = selectionFromEvidence(
    harnessEvidenceAt(root, registered),
    registered,
  );
  return isNeedsChoice(found)
    ? {
        ...found,
        unsupported: unsupportedFilesAt(root),
        loadable: loadableFiles(registered, readerOf(root)),
      }
    : found;
}

/**
 * The harnesses a command runs for — ONE answer, for a reader, a compile and an
 * install alike:
 *
 *   1. `--harness=` → that one (throws if unknown), with the roots declared
 *      under it;
 *   2. `.testbudrc.json#harnesses` → ALL of them (throws on an unknown key);
 *   3. otherwise every harness the repository has OWN files of
 *      ({@link harnessEvidenceAt}), and `needs-choice` when it has none.
 *
 * `registered` is the registry, however many harnesses it holds; a test hands in
 * a longer one.
 */
export function resolveHarnessSelection(
  input: HarnessSelectionInput,
  registered: NonEmpty<HarnessAdapter> = ADAPTERS,
): HarnessSelection {
  const { root, flag = "", declared = {} } = input;
  if (flag !== "") {
    const adapter = adapterNamed(flag, registered);
    const roots = rootsDeclaredFor(adapter, declared);
    return {
      kind: "chosen",
      harnesses: [{ adapter, roots, basis: { kind: "flag" } }],
    };
  }
  const harnesses = nonEmpty(
    resolveDeclaredHarnesses(declared, registered).map(
      (d): SelectedHarness => ({ ...d, basis: { kind: "config" } }),
    ),
  );
  return harnesses === undefined
    ? selectionAt(root, registered)
    : { kind: "chosen", harnesses };
}
