/**
 * PluginLayout — the plugin/repo LAYOUT port (hexagonal format axis, the
 * filesystem half). A harness's plugin layout is where its instruction file,
 * skills, subagents, commands, hooks and settings live on disk, plus the env
 * token expanded to the plugin root. The loader (`loadPlugin`) reads those from
 * this descriptor instead of hard-coding Claude Code's `.claude-plugin/` /
 * `.claude/` conventions, so a second harness (Codex) supplies its own
 * `PluginLayout` and reuses the same loader.
 *
 * Paths are repo-relative (POSIX-style, `join`-friendly). The Claude Code
 * implementation is `claudeCodeLayout` in `src/adapters/claude-code/layout.ts`.
 */
import type { Load } from "./load.js";
import type { SurfaceSources } from "./surface-source.js";
import type { OutputStyleRules } from "./output-style.js";
import type { EnabledPluginsReader } from "./enabled-plugins.js";
import type { HookSwitchesReader } from "./hook-switches.js";
import type { InstructionChain } from "./instruction-chain.js";
import type { InitRowFacts } from "./hook-protocol.js";
import type { NonEmpty } from "./harness-evidence.js";
import type {
  ConfigFile,
  FileFolder,
  HookFile,
  McpFile,
  SettingsFiles,
  SurfaceFolders,
} from "./layout-files.js";

/**
 * How a harness's settings carry a hook's failure policy; see {@link PluginLayout.hookFailureWiring}.
 *
 * @public
 */
export type HookFailureWiring = "handler-field" | "shell-ending";

/**
 * The three kinds of MODEL SURFACE — a thing a session can invoke by name.
 *
 * Instructions are deliberately not here: an instruction is READ, a surface is
 * CALLED. That is why {@link PluginLayout.rules} is not a key — counted, not
 * felt: five of the seven consumers that range over the surfaces would have had
 * to grow a `kind !== "rules"` branch (the empty-machine decision, the per-kind
 * counts, the shape table, the known-homes map, `executableSourceDirs`), which
 * is the per-value branch this record exists to remove.
 *
 * @public
 */
export type SurfaceKind = "skill" | "agent" | "command";

/**
 * How a manifest key that lists surface paths combines with that surface's
 * default directory: `replaces` (the default directory is no longer read) or
 * `adds` (it is read too, and the listed paths load beside it).
 *
 * @public
 */
export type ManifestSurfaceCombine = "replaces" | "adds";

/**
 * One manifest key that lists where a surface's files are, e.g. Claude Code's
 * `"agents": ["./reviewer.md"]` in `plugin.json`. One variant per kind of
 * entry, so a field that only one kind honours cannot be set on another.
 *
 * @public
 */
export type ManifestSurfaceKey =
  /** Each listed path names one file. */
  | (ManifestKeyBase & { readonly entries: "file" })
  /**
   * Each listed path names a directory (`"."` is the plugin root). A listed
   * directory holding `entryMarker` is ONE entry, keyed by the folder's name
   * (the plugin's, for `"."`); any other holds entries of its own (e.g.
   * `SKILL.md`: a skill folder, or a folder of skill folders).
   */
  | (ManifestKeyBase & {
      readonly entries: "dir";
      readonly entryMarker: string;
    })
  /**
   * Each listed path names a file or a directory of files. With `namedObject`
   * the key also takes an object of `name → { source }` or
   * `name → { content }`: a file path, or the surface's text inline.
   */
  | (ManifestKeyBase & {
      readonly entries: "file-or-dir";
      readonly namedObject: boolean;
    });

/**
 * What every manifest surface key says: its name, and how it combines with the
 * default directory.
 *
 * @public
 */
export interface ManifestKeyBase {
  /** The manifest key, e.g. `agents`. */
  readonly key: string;
  /** Whether it replaces the default directory or adds to it. */
  readonly combine: ManifestSurfaceCombine;
}

/**
 * The manifest keys a harness reads surface paths from, by surface kind
 * (absent = the manifest names no surface paths).
 *
 * @public
 */
export type ManifestSurfaces = Readonly<
  Partial<Record<SurfaceKind, ManifestSurfaceKey>>
>;

/**
 * Where a harness declares Language Server Protocol (LSP) servers: a manifest
 * key and a default config file at the plugin root.
 *
 * @public
 */
export interface LspServerSources {
  /** The manifest key, e.g. `lspServers`. */
  readonly manifestKey: string;
  /** The config files at the plugin root, e.g. `[".lsp.json"]`. */
  readonly files: NonEmpty<string>;
}

/**
 * What belongs to one harness in a repository: files by exact path, folders
 * with everything under them.
 *
 * @public
 */
export interface OwnedPaths {
  readonly files: readonly string[];
  readonly dirs: readonly string[];
}

/**
 * Where one harness keeps the files testbud reads: its instruction file, its
 * model surfaces, its hook registrations and settings, plus the env token
 * expanded to the plugin root. The loader reads all of it from this descriptor
 * rather than hard-coding one harness's conventions, which is what lets a
 * second harness be a VALUE passed to the same loader instead of a fork of it.
 *
 * EVERY FIELD HOLDS ITS FACT ONCE: what can be derived from the lists is a
 * function (`surfaceDirs`, `executableSourceDirs`, `projectHome`), never a
 * second field that could disagree with them.
 *
 * @public
 */
export interface PluginLayout {
  /** Stable identifier, e.g. "claude-code". */
  readonly name: string;
  /**
   * The folders each model surface is read from, highest precedence first
   * (the order of EVERY list in this interface). At least one kind is required
   * (conformance); a kind this harness does not have is an absent key.
   */
  readonly surfaces: SurfaceFolders;
  /**
   * The folders of path-scoped rule files, e.g. `.claude/rules` (absent = this
   * harness has no such layer). Not in {@link surfaces}: an instruction is
   * read, not invoked.
   */
  readonly rules?: NonEmpty<FileFolder>;
  /**
   * The project's settings files (absent = this harness has none). The first
   * of `repo` is the one testbud writes; `local` ones are read, never scored.
   */
  readonly settings?: SettingsFiles;
  /**
   * The hook files a harness reads beside its settings and manifest, e.g.
   * `hooks/hooks.json` (absent = none: hooks are only in the settings, or are
   * code modules rather than shell hooks).
   */
  readonly hookFiles?: NonEmpty<HookFile>;
  /**
   * The files that declare MCP servers, and the key in each. Of one name
   * declared twice, the first file here wins.
   */
  readonly mcpFiles: readonly McpFile[];
  /**
   * The plugin manifests, e.g. `.claude-plugin/plugin.json`: the first that
   * exists is the manifest. Empty for a harness whose plugins have none.
   */
  readonly manifests: readonly ConfigFile[];
  /** Tokens expanded to the plugin's absolute root in hook commands. */
  readonly pluginRootTokens: readonly string[];
  /**
   * The plugin-marketplace listings, e.g. `.claude-plugin/marketplace.json`
   * (absent = this harness has no marketplace file).
   */
  readonly marketplaces?: readonly string[];

  /** Top-level instruction file, e.g. `CLAUDE.md`. */
  readonly instructionFile: string;
  /**
   * The files and folders that are this harness's OWN, repo-relative: one of
   * them in a repository means the repository targets this harness. A path has
   * one owner among all harnesses, or none, so a file you read but did not name
   * (`AGENTS.md`, `.agents/`, `.mcp.json`, another tool's folder) is left out,
   * and a folder any project may have (`skills/`, `hooks/`) is too.
   */
  readonly owns: OwnedPaths;
  /**
   * The files, as paths relative to a folder, that decide what this harness
   * loads from a FOLDER below the root once the agent works there (e.g.
   * `CLAUDE.md`, `AGENTS.md`, `.claude/CLAUDE.md`). The on-demand check looks
   * for these in every folder — a dot-directory only where a path spells it —
   * and hands them to `instructionChain`, which decides which of them load. Optional: absent ⇒ the harness's folder
   * files are not modelled, and the check says so.
   */
  readonly folderInstructionFiles?: readonly string[];
  /**
   * Manifest keys that list a surface's paths, e.g. `"agents": ["./x.md"]`
   * (absent = this harness reads surfaces only from {@link surfaces}). Read
   * from the plugin root's manifest only. See {@link ManifestSurfaces}.
   */
  readonly manifestSurfaces?: ManifestSurfaces;
  /**
   * Where a plugin declares LSP servers (absent = this harness has none). A
   * plugin that ships only LSP servers is loaded by the harness, so it is not
   * an empty machine; testbud checks nothing in it.
   */
  readonly lspServers?: LspServerSources;
  /**
   * Where this harness keeps output styles and how it switches one on (absent =
   * this harness has none). Not a {@link SurfaceKind}: like a rules file, a
   * style is read into the session, not invoked. See `output-style.ts`.
   */
  readonly outputStyles?: OutputStyleRules;
  /**
   * How deep a session finds a `SKILL.md` under a skill folder (absent =
   * {@link ONE_FOLDER_PER_SKILL}). See {@link SkillDiscovery}.
   */
  readonly skillDiscovery?: SkillDiscovery;
  /**
   * How this harness finds and reads its skills, agents or commands when they
   * are not one markdown file per folder entry (absent = {@link surfaces} and
   * markdown under a YAML header). See {@link SurfaceSources}.
   */
  readonly experimental_sources?: SurfaceSources;
  /**
   * What this harness loads in one repository, where that depends on the
   * repository (absent = every file listed here loads). See {@link Load}.
   */
  readonly experimental_load?: Load;
  /**
   * The plugins a repository's committed settings switch on. Absent means the
   * harness has no such setting.
   *
   * @experimental One harness implements it so far; the shape may change.
   */
  readonly experimental_enabledPlugins?: EnabledPluginsReader;
  /**
   * The settings that switch hooks off, as one settings or hook file sets
   * them. A harness that has no such setting returns none; absent means nobody
   * looked, and testbud says nothing about whether a hook runs.
   *
   * @experimental The shape may change.
   */
  readonly experimental_hookSwitches?: HookSwitchesReader;
  /**
   * Which of the instruction-shaped files the DOMAIN enumerated this harness
   * loads at a repo-root session, in load order — and for every one it does not
   * load, WHY. Pure: a function of `files` alone, with no root, no `node:`
   * module and no way to name a path the domain did not open.
   *
   * 🔴 IT REPLACED A GLOB MINI-LANGUAGE AND ITS PRIVATE INTERPRETER.
   * `HarnessDialect.instructionBudget.alwaysLoaded` was an array of globs an
   * ADAPTER wrote and the CORE walked the repository to expand, so shipping
   * `"**\/AGENTS.md"` made testbud read every directory of somebody else's
   * project. See `./instruction-chain.ts` for the three defects that had, and
   * for why none of them is expressible as a better glob.
   *
   * {@link instructionFile} still names the PRIMARY root file — the one
   * `compile` writes, `init` scaffolds and `detect` scores. Whether it is in the
   * loaded chain, and what else is, is this method's answer and never that
   * field's.
   */
  instructionChain(files: Readonly<Record<string, string>>): InstructionChain;
  /**
   * The imports an instruction file consists of — the targets as written, no
   * import sigil — or `undefined` when it carries anything else. Such a file is
   * a REDIRECT: it gives the harness nothing but a pointer, and the obligation
   * to have a spec moves to what it points at (`core/instruction-kind.ts`).
   * ABSENT ⇒ this harness does not follow imports, so to it such a file is
   * plain text and never a redirect.
   *
   * @experimental One harness implements it so far; the shape may change.
   */
  readonly experimental_redirectTargets?: (
    text: string,
  ) => readonly string[] | undefined;
  /**
   * The directory a plugin keeps its EXECUTABLE HOOK SCRIPTS in (`hooks`) —
   * distinct from where the hooks are REGISTERED ({@link hookFiles},
   * {@link settings}). Absent means the harness has no scripts directory to
   * scan (OpenCode's hooks are in-process code modules).
   * It cannot be derived from {@link hookFiles}: `hooks/hooks.json` sits beside
   * its scripts and `.codex/hooks.json` does not.
   */
  readonly hookScriptsDir?: string;
  /**
   * Tokens that root a path at the PROJECT being scanned, braced form
   * (`${CLAUDE_PROJECT_DIR}`); the unbraced spelling is derived. Optional — a
   * harness with no such variable omits it.
   *
   * 🔴 SEPARATE FROM {@link pluginRootTokens}, and its absence made a whole
   * surface kind invisible. `hookScripts` stripped only the plugin token, so a
   * project's own `"$CLAUDE_PROJECT_DIR/.claude/hooks/x.sh"` — Claude Code's
   * DOCUMENTED spelling for a project hook, because hooks do not run with a
   * stable cwd — failed `existsSync` and was dropped. MEASURED on a real
   * consumer repo: `audit` listed sixteen hooks and the SURFACE list held zero.
   */
  readonly projectRootTokens?: readonly string[];
  /**
   * Where this harness's settings say what a FAILED hook does to the action it
   * fired on — the hook could not answer (a crash, a stale stamp, a missing
   * file), which is not the same as answering `deny`.
   *
   * - `"handler-field"`: each handler entry carries the policy as a key (Claude
   *   Code's `onFailure: "block" | "continue"`), and `compile` writes it from the
   *   hook's role. The command then carries no `|| exit N` ending, so the
   *   runtime's own exit code (2 = the hook denied, 1 = it failed) reaches the
   *   harness unchanged.
   * - `"shell-ending"` (also when absent): the harness has no such key, so the
   *   policy rides on the command's `|| exit N` ending — `|| exit 2` makes any
   *   failure block, `|| exit 0` makes it pass.
   *
   * Optional (additive): a third-party layout without it keeps the ending it
   * had. On the LAYOUT, not the hook protocol, because it decides how a
   * compiled line is SPELLED, and `lint` reads a line by identity with that
   * spelling from the layout alone (the browser engine is never handed a
   * protocol).
   */
  readonly hookFailureWiring?: HookFailureWiring;
  /**
   * What this harness calls its shell tool in a hook event (`tool_name`), when
   * that is not `Bash`. A compiled hook is written once, for `Bash`: `compile`
   * writes this name into the matcher and the command line, and the runtime
   * reads an event of it as a `Bash` one. Without it a guard on a harness that
   * says `Shell` is wired, runs, and allows everything.
   *
   * One word of letters, digits, `_` and `-`. On the layout for the reason
   * `hookFailureWiring` is.
   */
  readonly experimental_hookShellTool?: string;
  /**
   * The facts the hook rows `testbud init` writes are rendered from, the same
   * value the harness's `HookProtocol` carries. On the layout for the reason
   * `hookFailureWiring` is: `lint` recognises a row by identity, and the
   * browser engine is never handed a protocol. Optional (additive): absent ⇒
   * the harness has no rows, and none is read as testbud's own.
   */
  readonly initRows?: InitRowFacts;
}

/** The kinds, in the order every derived list emits them. Iterating a record's
 *  own keys would make the output depend on literal order in each layout; this
 *  makes it depend on nothing. */
export const SURFACE_KINDS = ["skill", "agent", "command"] as const;

/**
 * Where under the session's skills folder a harness finds a `SKILL.md`: the
 * number of directories between the folder and the file, and whether a
 * directory whose name starts with `.` is entered.
 *
 * WHY A LAYOUT FACT AND NOT A CORE CONSTANT. The always-loaded skill listing
 * read exactly `<skills folder>/<dir>/SKILL.md`, which is Claude Code's shape and
 * not Codex's: Codex walks a repository skill root recursively (`max_depth` 6
 * in `codex-rs/ext/skills/src/loader/discovery.rs`, hidden directories
 * pruned), so a skill grouped under `.agents/skills/<group>/<name>/` loaded in
 * every session and was left out of the gated sum. Measured on codex-cli
 * 0.153.0: a `SKILL.md` directly in the folder, and one six directories down,
 * are both listed; seven down, or under a `.`-directory, are not.
 *
 * The two readers — the pure filter in `core/always-loaded.ts` and the disk
 * walk in `surface-discovery-fs.ts` — both ask {@link sessionSkillDirs}, so
 * they cannot disagree about which files exist.
 *
 * @public
 */
export interface SkillDiscovery {
  /** Fewest directories between the skills folder and a `SKILL.md`. */
  readonly minDepth: number;
  /** Most directories between the skills folder and a `SKILL.md`. */
  readonly maxDepth: number;
  /** Whether a directory whose name starts with `.` is skipped. */
  readonly skipHidden: boolean;
}

/** One directory per skill, `<skills folder>/<name>/SKILL.md` — Claude Code's shape. */
export const ONE_FOLDER_PER_SKILL: SkillDiscovery = {
  minDepth: 1,
  maxDepth: 1,
  skipHidden: false,
};

/** The layout's skill discovery, defaulted. */
export const skillDiscoveryOf = (
  layout: Pick<PluginLayout, "skillDiscovery">,
): SkillDiscovery => layout.skillDiscovery ?? ONE_FOLDER_PER_SKILL;

/** The file that makes a directory a skill, the one {@link sessionSkillDirs} looks for. */
export const SESSION_SKILL_FILE = "SKILL.md";

/**
 * The directories between the skills folder and a `SKILL.md`, for a path
 * RELATIVE to that folder — or `null` when the harness would not read it.
 */
export function sessionSkillDirs(
  rel: string,
  discovery: SkillDiscovery,
): readonly string[] | null {
  const segments = rel.split("/");
  if (segments.at(-1) !== SESSION_SKILL_FILE) return null;
  const dirs = segments.slice(0, -1);
  const fits =
    dirs.length >= discovery.minDepth &&
    dirs.length <= discovery.maxDepth &&
    dirs.every((d) => d !== "" && !(discovery.skipHidden && d.startsWith(".")));
  return fits ? dirs : null;
}

/**
 * How DEEP a harness reads its agents folder — the one statement
 * of that rule, as a RegExp source fragment matching the part of a path AFTER
 * `<agentDir>/`. Anchor-free on purpose, so each caller can bound it its own way
 * (`(?:^|/)agents/` + this + `$` in the scan classifier; `^<prefix>/` + this +
 * `$` in the coverage discoverers).
 *
 * 🔴 IT USED TO SAY `[^/]+`, in THREE independent places, and the vendor
 * documents the opposite. Verbatim from `https://code.claude.com/docs/en/sub-agents`:
 *
 * > Claude Code scans `.claude/agents/` and `~/.claude/agents/` **recursively**,
 * > so you can organize definitions into subfolders such as `agents/review/` or
 * > `agents/research/`.
 *
 * > **Plugin `agents/` directories are also scanned recursively.** Unlike project
 * > and user scopes, a subfolder inside a plugin's `agents/` directory becomes
 * > part of the scoped identifier: a file at `agents/review/security.md` in
 * > plugin `my-plugin` registers as `my-plugin:review:security`.
 *
 * Measured 2026-08-18 on `rsmdt/the-startup` @ `88d447c7`: 16 agent files under
 * `plugins/team/agents/`, 2 read. The plugin was still GRADED — B (80/100) over
 * 12.5% of its subagents — so the number was not merely incomplete, it was
 * flattering. Twelve real malformed-frontmatter defects sat in the unread 87.5%.
 *
 * The readers are the scan classifier (`makeClassifier`, scan-core.ts) and the
 * coverage discoverer (`test-coverage.ts`).
 * They disagreed silently because each spelled the rule itself; they now quote
 * this. A fourth reader that hard-codes a depth is the defect coming back.
 */
export const AGENT_FILE_LEAF_RE = "(?:.+/)?[^/]+\\.md";

/**
 * A subagent's identity, per the same docs paragraph: the path under
 * `<agents folder>/` with `/` → `:` and the `.md` dropped, so plugin
 * `agents/review/security.md` is `review:security` (the scoped identifier minus
 * its plugin prefix, which the scan of a single plugin dir does not know).
 *
 * 🔴 NOT COSMETIC — it is what keeps recursion from introducing a defect of its
 * own. A basename cannot be unique once the dir is read recursively:
 * `agents/a/review.md` and `agents/b/review.md` would both be "review", and the
 * delegation graph keys agents BY NAME (`pathByName`, `delegatesTo`), so one
 * would silently swallow the other's path and neither would delegate to its
 * namesake. A path-derived name is unique by construction, so that collision has
 * nowhere to live. Degenerates to today's basename for a top-level agent, which
 * is why no existing report changes.
 *
 * Returns null when `path` holds no `<agents folder>/` segment (not an agent file).
 */
export function agentSurfaceName(
  path: string,
  agentDir: string,
): string | null {
  if (!agentDir) return null;
  const marker = `${agentDir}/`;
  // The FIRST occurrence sitting at a real path boundary — start-of-path or just
  // after a `/`. Both halves matter and one of them is easy to get wrong:
  // requiring the boundary stops `my-agents/x.md` being read as `agents/x.md`,
  // and CONTINUING the search past a non-boundary hit is what keeps this
  // agreeing with the classifier, whose `(?:^|/)agents/` skips the same way.
  // Taking `indexOf` once and rejecting it would return null for
  // `myagents/x/agents/y.md` — a path the classifier calls an agent — so the two
  // would disagree about the very file they are both looking at.
  let at = -1;
  for (
    let i = path.indexOf(marker);
    i !== -1;
    i = path.indexOf(marker, i + 1)
  ) {
    if (i === 0 || path[i - 1] === "/") {
      at = i;
      break;
    }
  }
  if (at === -1) return null;
  const tail = path.slice(at + marker.length);
  if (tail === "" || !tail.endsWith(".md")) return null;
  return tail.slice(0, -".md".length).split("/").join(":");
}
