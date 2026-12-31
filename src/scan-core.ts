/**
 * scan-core — the PURE, NODE-FREE detector runtime behind `testbud audit`.
 *
 * These are the deterministic surface detectors `scanPlugin` (disk, src/scan.ts)
 * and `scanFiles` (browser, src/scan-files.ts) BOTH run — one detector, no drift.
 * They were split out of `scan.ts` so the in-browser audit engine can import them
 * WITHOUT dragging `scan.ts`'s node-only runtime deps (plugin-loader/crypto,
 * core/mcp/child_process, test-coverage/glob, node:fs) into the bundle: every
 * import below is node-free (path ops from the node-free `./posix-path.js`; all
 * filesystem IO is INJECTED by the caller, never imported here). `scan.ts`
 * re-exports everything here (`export *`) so its public surface is unchanged.
 *
 * The only edge back to `scan.ts` is TYPE-ONLY (the report shapes), elided at
 * build, so there is no runtime cycle — `scan.ts` requires `scan-core.js`, never
 * the reverse.
 */
import {
  flatMap,
  identity,
  pick,
  pipe,
  sortBy,
  unique,
  uniqueBy,
} from "remeda";
import { dirname, join, relative, resolve } from "./posix-path.js";

import {
  verifyToolContract,
  scoredIssues,
  advisoryIssues,
  disallowedToolIssues,
  type ToolIssue,
} from "./core/tool-contract.js";
import type { HookEventIssue } from "./core/hook-events.js";
import { editDistance } from "./core/edit-distance.js";
import { loadFrontmatter, type LoadVerdict } from "./core/frontmatter-read.js";
import { assertNever } from "./core/assert-never.js";
import {
  findDescriptionOverlaps,
  type DescribedSurface,
  type DescriptionOverlap,
} from "./core/description-overlap.js";
import {
  findDescriptionBudgetIssues,
  type DescriptionBudgetIssue,
} from "./core/skill-description-budget.js";
import { verifyMcpToolServers } from "./core/mcp-tool.js";
import {
  dialectSupportsSkillFence,
  forkTrifectaIssue,
  lethalTrifectaIssues,
  skillTrifectaIssue,
  type TrifectaFinding,
} from "./core/lethal-trifecta.js";
import type { ForkReading, SkillFileOnDisk } from "./core/skill-fence.js";
import type { TrifectaDetectors } from "./core/purity-contract.js";
import { skillResourceIssues } from "./core/skill-resources.js";
import { resolveAllowedTools } from "./core/allowed-tools.js";
import {
  readStamp,
  type StampCheck,
  type StampReading,
} from "./core/compiled-stamp.js";
import {
  commandNamesRef,
  type HookLinePlan,
  type HookLineRuns,
} from "./core/hook-command.js";
import { skillLeftOut } from "./core/skill-load.js";
import { skillMissingFence } from "./core/skill-missing-fence.js";
import type { SkillRefSource } from "./skill-refs.js";
import type {
  SkillRecord,
  SurfaceHeader,
  SurfaceRecord,
} from "./core/surface-source.js";
import { labelOf, type ReadSurface } from "./core/read-surface.js";
import {
  delegationTrifectaIssues,
  type CapabilityNode,
} from "./core/delegation-trifecta.js";
import { effectSurface } from "./core/effects.js";
import {
  sessionSkillDirs,
  skillDiscoveryOf,
  type PluginLayout,
  type SurfaceKind,
} from "./core/layout.js";
import { foldersOf } from "./core/layout-lists.js";
import {
  agentLoad,
  type AgentFileDialect,
  type AgentLoad,
} from "./core/agent-files.js";
import { agentNameIn, isFileOf, isRuleFile } from "./core/surface-files.js";
import type { AgentRole, HarnessDialect } from "./core/dialect.js";
import type { FolderScope } from "./core/layout-files.js";
import {
  normalizeHooks,
  type HookBlock,
  type HookRegistration,
} from "./core/hook-normalize.js";
import type { HookScriptEntry } from "./core/hook-block-ineffective.js";
import type { HookMatcherEntry } from "./core/hook-matcher.js";
import type {
  ScanSkill,
  ScanAgent,
  ScanHook,
  HookStatus,
  FrontmatterIssue,
  SubagentFieldsIssue,
  FrontmatterValueIssue,
  FrontmatterParseIssue,
  ScanTrifectaFinding,
  SurfacePlace,
  ScanSkillFenceFinding,
  ScanDelegationFinding,
  HarnessScan,
  VocabularyNote,
  VocabularyNoteTerm,
} from "./scan.js";

/** What the harness made of the entry's header; a record that says nothing loaded. */
const headerKind = ({ header }: SurfaceRecord): SurfaceHeader["kind"] =>
  header?.kind ?? "loaded";

/** A header the harness ignores: a tool list in it bounds nothing. */
const headerDropped = (record: SurfaceRecord): boolean =>
  headerKind(record) === "dropped";

/** The name written, else the one the harness gives. */
const nameOf = ({ record, loadedAs }: ReadSurface): string =>
  record.name ?? loadedAs;

/** The text the selector keys on: the description, else the first paragraph. */
const effectiveDescription = (record: SurfaceRecord): string | undefined =>
  record.description ?? firstBodyParagraph(record.body);

/** Which entry of its file a unit is, said only where a file holds several. */
const idField = ({
  entry,
}: Pick<ReadSurface, "entry">): Pick<SurfacePlace, "id"> =>
  entry.id === undefined ? {} : { id: entry.id };

/** Where a finding about one unit points. */
const placeOf = ({ path, id }: SurfacePlace): SurfacePlace => ({
  path,
  ...(id === undefined ? {} : { id }),
});

/**
 * The trifecta detectors this scan runs, for compile to refuse with: a skill
 * or agent compile refuses exactly what lint would report (one detector, no
 * drift). The composition root hands them to `compileSkill`/`compileAgent`,
 * and the agent scan below calls the same object.
 */
export const TRIFECTA_DETECTORS = {
  skill: skillTrifectaIssue,
  unit: lethalTrifectaIssues,
  gradesSkillPools: dialectSupportsSkillFence,
} satisfies TrifectaDetectors;

/**
 * Per-kind surface classifiers, built from the folders the harness's
 * `PluginLayout` lists, each with its own file suffix. Every folder is matched
 * at a real path boundary (start-of-path or a `/`), so a directory whose NAME
 * merely ends in the keyword isn't misclassified: the skill
 * `skills/dispatching-parallel-agents/SKILL.md` must NOT register as an agent
 * named "SKILL" (the `-agents/` substring), which real plugins like
 * obra/superpowers ship. See scan.test.ts for the regression cases.
 */
export interface SurfaceClassifier {
  readonly isSkill: (f: string) => boolean;
  readonly isAgent: (f: string) => boolean;
  readonly isCommand: (f: string) => boolean;
  /**
   * The subagent identity for a path `isAgent` accepts — the layout-scoped name
   * from {@link agentNameIn}. Lives here because the classifier is already the
   * one thing holding the layout's folders; a caller deriving the name itself
   * would be free to derive a different one. Null for a path this classifier
   * does not call an agent.
   */
  readonly agentName: (f: string) => string | null;
  /**
   * A path-scoped RULES file (`.claude/rules/<name>.md`): an INSTRUCTION
   * surface, not an invocable one. Always false for a layout with no `rules`.
   */
  readonly isRule: (f: string) => boolean;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The folders of `kind` as one pattern, or `null` when the harness has none. */
function dirsPattern(layout: PluginLayout, kind: SurfaceKind): string | null {
  const dirs = foldersOf(layout, kind).map((f) => escapeRe(f.dir));
  return dirs.length === 0 ? null : `(?:${dirs.join("|")})`;
}

/** Whether a path holds the pattern at a path boundary; never, for no pattern. */
const matcherOf = (pattern: string | null): ((f: string) => boolean) => {
  if (pattern === null) return () => false;
  const re = new RegExp(`(?:^|/)${pattern}`);
  return (f) => re.test(f);
};

/** The `SKILL.md` files in the layout's skill folders, as deep as the harness looks. */
function skillFilesOf(layout: PluginLayout): (f: string) => boolean {
  const homes = foldersOf(layout, "skill").map((f) => `${f.dir}/`);
  const discovery = skillDiscoveryOf(layout);
  const isRead = (path: string): boolean =>
    homes.some(
      (home) =>
        path.startsWith(home) &&
        sessionSkillDirs(path.slice(home.length), discovery) !== null,
    );
  return (f) => {
    const parts = f.split("/");
    return parts.some((_, from) => isRead(parts.slice(from).join("/")));
  };
}

/** `pattern` over the folders of two kinds; `null` when the harness lacks either. */
const nesting = (
  outer: string | null,
  between: string,
  inner: string | null,
): string | null =>
  outer === null || inner === null ? null : `${outer}/${between}${inner}/`;

/**
 * The classifier of one layout.
 *
 * A subagent lives under an agents folder AT ANY DEPTH (the harness reads it
 * recursively), but never under ANOTHER surface's folder. Two real nestings are
 * excluded as false positives:
 *   - `skills/<x>/agents/…`: skill-internal worker docs (Anthropic's skill-creator)
 *   - `commands/agents/…`: a COMMAND namespaced `/agents:…` (ruvnet/claude-flow)
 * and one mirror of them: `agents/<x>/skills/<y>/SKILL.md` is a subagent, since
 * the harness reads skills from its own skills folders and every file under
 * `agents/`, so it is not counted as a skill too.
 *
 * Rules have a home at the repository root and nowhere else, so `.github/rules/`
 * is no rule of a harness that keeps them in `.claude/rules/`.
 */
export function makeClassifier(layout: PluginLayout): SurfaceClassifier {
  const skill = dirsPattern(layout, "skill");
  const agent = dirsPattern(layout, "agent");
  const command = dirsPattern(layout, "command");
  const inSkill = skillFilesOf(layout);
  const skillInAgent = matcherOf(nesting(agent, "(?:.+/)?", skill));
  const agentInSkill = matcherOf(nesting(skill, ".+/", agent));
  const agentInCommand = matcherOf(nesting(command, "(?:.+/)?", agent));
  const isAgent = (f: string): boolean =>
    isFileOf(layout, "agent", f) && !agentInSkill(f) && !agentInCommand(f);
  return {
    isSkill: (f) => inSkill(f) && !skillInAgent(f),
    isAgent,
    isCommand: (f) => isFileOf(layout, "command", f),
    isRule: (f) => isRuleFile(layout, f),
    agentName: (f) => (isAgent(f) ? agentNameIn(layout, f) : null),
  };
}

/**
 * ONE classifier over SEVERAL layouts — a path is a skill if ANY declared
 * harness would read it as one.
 *
 * 🔴 IT EXISTS BECAUSE A MERGED FILE MAP HAS NO SINGLE LAYOUT. A repo declaring
 * `{"harnesses": {"claude-code": {…}, "codex": {}}}` is read under BOTH layouts
 * and the two file maps merge into one, at which point classifying with one
 * layout drops the other's surfaces on the floor — Codex's `prompts/x.md` is not
 * a Claude Code command, and silently counting it as nothing is the same shape of
 * bug as reading no surfaces and grading A (100).
 *
 * `agentName` answers from the FIRST layout that calls the path an agent, so the
 * name is always the one the layout that claimed it would give — never a name
 * derived under a layout that would not have read the file at all.
 *
 * A single-layout list behaves byte-identically to {@link makeClassifier}, which
 * is what lets every existing caller keep passing one layout.
 */
export function makeUnionClassifier(
  layouts: readonly PluginLayout[],
): SurfaceClassifier {
  const cs = layouts.map(makeClassifier);
  const any =
    (pick: (c: SurfaceClassifier) => (f: string) => boolean) =>
    (f: string): boolean =>
      cs.some((c) => pick(c)(f));
  return {
    isSkill: any((c) => c.isSkill),
    isAgent: any((c) => c.isAgent),
    isCommand: any((c) => c.isCommand),
    isRule: any((c) => c.isRule),
    agentName: (f) => cs.find((c) => c.isAgent(f))?.agentName(f) ?? null,
  };
}

/**
 * The first prose paragraph of a SKILL.md body (after the frontmatter and any
 * leading `#` headings) — Claude Code's FALLBACK skill description when the
 * frontmatter omits `description`. Used so the trigger-surface check doesn't
 * overclaim "can't trigger" for a skill that has a usable body paragraph.
 */
function firstBodyParagraph(body: string): string | undefined {
  const para: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const t = line.trim();
    if (t === "" || t.startsWith("#")) {
      if (para.length > 0) break; // end of the first paragraph
      continue; // skip leading blanks / headings
    }
    para.push(t);
  }
  return para.join(" ").trim() || undefined;
}

/** The plugin-root + dialect context skill scanning needs. */
export interface SkillScanContext {
  readonly root: string;
  readonly dialect: HarnessDialect;
  /** OPT-IN top-level shared-resource dirs (`.testbudrc.json` `sharedDirs`). */
  readonly sharedDirs?: readonly string[];
  /**
   * The REPO root the `sharedDirs` are declared relative to (where `.testbudrc.json`
   * lives) — distinct from the scan `root`, which may be a scoped SUBDIR (e.g.
   * `lint packages/foo`). A shared-dir ref resolves against THIS, not the subdir,
   * so a scoped scan doesn't false-flag the top-level shared tree. Defaults to
   * `root` (unchanged when scanning the repo root itself).
   */
  readonly sharedDirsRoot?: string;
  /**
   * REQUIRED existence check for bundled-resource resolution. The disk scan
   * (`scanPlugin`) injects `node:fs` `existsSync`; the browser file-map engine
   * (`scanFiles`) a map-backed impl — so the same `scanSkills` runs on disk OR
   * in the browser with no `node:` import in this node-free module.
   */
  readonly existsSync: (p: string) => boolean;
  /**
   * Read a SKILL.md back through the harness's fence port: which agent, if
   * any, it runs in. The disk scan wires it with every agent file the port's
   * globs find; left off (the browser twin), every skill is read by its own
   * frontmatter, as before.
   */
  readonly readFork?: (skill: SkillFileOnDisk) => ForkReading;
  /**
   * The installed package a skill directory comes from, or undefined for the
   * repo's own skill (`./core/installed-package.ts`). Left off (the browser
   * twin), every skill is the repo's own and graded.
   */
  readonly installedFrom?: (skillDir: string) => string | undefined;
  /**
   * How to judge testbud's own stamp on a compiled file. The disk scan injects
   * `sha256short` and `existsSync`; left off (the browser twin has no hash),
   * no stamp is read, so no opt-out is honoured — it fails closed.
   */
  readonly stamp?: StampCheck;
}

/**
 * The stamp reading a unit carries: only for a file testbud stamped, and only
 * when the host can hash. An unstamped file reads the same with or without a
 * hash, so the field is left off and the two engines agree on it.
 */
function stampField(
  md: string,
  check: StampCheck | undefined,
): { readonly stamp?: StampReading } {
  if (check === undefined) return {};
  const stamp = readStamp(md, check);
  return stamp.integrity.kind === "unstamped" ? {} : { stamp };
}

/**
 * A unit's trifecta and stamp reading together, the opt-out applied — spread
 * into the scanned unit.
 */
function withStamp(
  md: string,
  check: StampCheck | undefined,
  trifecta: TrifectaFinding | null,
): {
  readonly trifecta: TrifectaFinding | null;
  readonly stamp?: StampReading;
} {
  const stamped = stampField(md, check);
  return { trifecta: afterOptOut(trifecta, stamped.stamp), ...stamped };
}

/**
 * The trifecta after the author's opt-out. An accepted
 * `dangerously-unrestricted` waives only what the SESSION supplies; a leg the
 * unit adds itself (`cause: "unit"`) or an ineffective fence stays reported.
 */
function afterOptOut(
  trifecta: TrifectaFinding | null,
  stamp: StampReading | undefined,
): TrifectaFinding | null {
  return stamp?.optOut.kind === "accepted" && trifecta?.cause === "session"
    ? null
    : trifecta;
}

/**
 * The trifecta of the tool pool a skill runs with. A FORKED skill runs in an
 * agent, so that agent's contract bounds it (testbud#664); any other skill is
 * bounded by its own `disallowed-tools:` (see `skillTrifectaIssue`).
 */
function skillPoolTrifecta(
  record: SkillRecord,
  fork: ForkReading,
  dialect: HarnessDialect,
): TrifectaFinding | null {
  if (fork.kind !== "not-forked") return forkTrifectaIssue(fork, dialect);
  return skillTrifectaIssue(record.disallowedTools ?? null, dialect, {
    // Whether that list came out of a block the harness DROPS — a fence
    // inside frontmatter that does not load is no fence.
    contractUnreadable: headerDropped(record),
    // Never a bound — read only to tell whether the skill ADDS a leg tool
    // itself, which makes the finding the skill's rather than the session's.
    preApproved: record.allowedTools ?? null,
  });
}

/**
 * The Safety-ring finding for one skill. A header behind a leading comment is
 * one a strict loader may skip, so it neither hides the skill nor fences it: the
 * skill is graded as headerless. Only a model-invocable skill can be hijacked by
 * attacker content, so a user-invoked one is excluded.
 */
function skillSafetyTrifecta(
  { record }: ReadSurface<"skill">,
  skill: {
    readonly fork: () => ForkReading;
    readonly dialect: HarnessDialect;
  },
): TrifectaFinding | null {
  if (headerKind(record) === "absent" || record.headerMayBeMissed === true)
    return skillTrifectaIssue(null, skill.dialect);
  if (record.userInvoked === true) return null;
  return skillPoolTrifecta(record, skill.fork(), skill.dialect);
}

/**
 * Which agent a skill runs in. Only a skill whose REAL path is known is read:
 * a materialized key does not say whether the file is the project's or a
 * plugin's, and only the project's agent name is known to resolve.
 */
function forkOf(
  ctx: SkillScanContext,
  { text, record }: ReadSurface<"skill">,
  onDiskDir: string | undefined,
): ForkReading {
  // A header a strict loader rejects names no agent: the skill runs in the session.
  if (
    ctx.readFork === undefined ||
    onDiskDir === undefined ||
    headerDropped(record)
  )
    return { kind: "not-forked" };
  const rel = relative(ctx.root, onDiskDir);
  if (rel === "" || rel.startsWith("..")) return { kind: "not-forked" };
  return ctx.readFork({ path: rel, content: text });
}

/**
 * The path to REPORT for a scanned surface (dogfood E1). A plugin skill/agent is
 * materialized under a SYNTHETIC canonical key (`keyOf`: the folder a project
 * keeps that kind in, e.g. `.claude/agents/x.md`) that does NOT exist on disk; `sources[key]`
 * holds the real absolute on-disk path. Report the real path made REPO-RELATIVE —
 * clickable in the terminal AND valid as a GitHub annotation `file=` — falling
 * back to the canonical key when no source is recorded (a repo-root surface whose
 * key already IS the real relative path). A source resolving OUTSIDE the scan root
 * (a `..`-escape, unusual) keeps its real absolute path rather than a phantom.
 */
export function reportedSurfacePath(
  canonicalKey: string,
  onDisk: string | undefined,
  root: string,
): string {
  if (onDisk === undefined) return canonicalKey;
  const rel = relative(root, onDisk);
  return rel !== "" && !rel.startsWith("..") ? rel : onDisk;
}

/**
 * Remap a batch of path-tagged findings from the synthetic materialize key to the
 * real on-disk path (dogfood E1) — in BOTH the `path` field AND any embedded
 * `message` (the detectors interpolate the key into their message text). Applied
 * at report assembly to the frontmatter-family findings, which iterate the loaded
 * file map's canonical keys directly (unlike ScanAgent/ScanSkill, whose `.path`
 * is already remapped). No-op for a finding whose key IS the real path.
 */
export function remapFindingPaths<
  T extends { readonly path: string; readonly message?: string },
>(findings: readonly T[], sources: Record<string, string>, root: string): T[] {
  return findings.map((f) => {
    const real = reportedSurfacePath(f.path, sources[f.path], root);
    if (real === f.path) return f;
    return {
      ...f,
      path: real,
      ...(typeof f.message === "string"
        ? { message: f.message.split(f.path).join(real) }
        : {}),
    };
  });
}

/**
 * Does the repo already ship its OWN test setup — a real `package.json` `test`
 * script, or a conventional test dir? Used by `audit` to credit an existing
 * testing story as OPTIONAL (a repo isn't scolded for surfaces with no testbud
 * test when it clearly tests some other way). Node-free + injectable so the same
 * detector runs on disk (`node:fs`) AND in the browser (map-backed), keeping the
 * disk report and the demo report byte-identical (the OUTPUT-PARITY the
 * scanFiles-vs-scanPlugin gate enforces).
 */
export function detectOwnTestSignal(
  root: string,
  io: {
    readonly readFile: (p: string) => string;
    readonly existsSync: (p: string) => boolean;
  },
): boolean {
  const pkg = io.readFile(join(root, "package.json"));
  if (pkg !== "") {
    try {
      const { scripts } = JSON.parse(pkg) as {
        scripts?: Record<string, string>;
      };
      const t = scripts?.test?.trim();
      if (t !== undefined && t !== "" && !/no test specified/i.test(t))
        return true;
    } catch {
      /* malformed package.json — ignore */
    }
  }
  return ["test", "tests", "__tests__", "spec", join("src", "test")].some((d) =>
    io.existsSync(join(root, d)),
  );
}

/** Where one skill lives, as {@link skillUnit} reads it. */
interface SkillPlace {
  readonly skillDir: string;
  readonly onDiskDir: string | undefined;
}

/**
 * A skill's Safety reading. A skill an installed package ships is that
 * package's surface: its own CI grades it, and the repo that installed it
 * cannot edit it (#752). It carries no trifecta here and is named, never dropped.
 */
function skillUnit(
  ctx: SkillScanContext,
  skill: ReadSurface<"skill">,
  at: SkillPlace,
): ReturnType<typeof withStamp> & { readonly installedFrom?: string } {
  const installedFrom = ctx.installedFrom?.(at.skillDir);
  if (installedFrom !== undefined)
    return { ...withStamp(skill.text, ctx.stamp, null), installedFrom };
  return withStamp(
    skill.text,
    ctx.stamp,
    skillSafetyTrifecta(skill, {
      fork: () => forkOf(ctx, skill, at.onDiskDir),
      dialect: ctx.dialect,
    }),
  );
}

export function scanSkills(
  found: readonly ReadSurface<"skill">[],
  ctx: SkillScanContext,
): ScanSkill[] {
  const { root, sharedDirs } = ctx;
  // `sharedDirs` are declared relative to the REPO root (config location), which
  // is `root` for a whole-repo scan but a PARENT when the scan is scoped to a
  // subdir. Resolve them against that, not the scoped subdir.
  const sharedDirsRoot = ctx.sharedDirsRoot ?? root;
  const out: ScanSkill[] = [];
  for (const skill of found) {
    const { key: path, record } = skill;
    // A plugin's skill is keyed where a project keeps one, so the loader says
    // where it really is; without a loader the key is the path.
    const source = skill.onDisk;
    const onDisk = source ?? resolve(root, path);
    // A skill's trigger surface is its frontmatter `description` OR — when that's
    // absent — Claude Code's fallback to the first body paragraph. Only when
    // NEITHER exists is the skill genuinely undescribed (can't be selected). The
    // explicit-frontmatter best-practice is the separate `skill-frontmatter` rule.
    const effectiveDesc = effectiveDescription(record);
    // Bundled-resource refs resolve against the skill's OWN dir (resources ship
    // beside the SKILL.md).
    const skillDir = dirname(onDisk);
    // Bundled refs resolve against the skill's OWN dir. A repo that shares a
    // top-level tree across skills (`sharedDirs` in .testbudrc.json) ALSO resolves
    // a ref under one of those declared dirs against the repo root — OPT-IN, so a
    // repo that doesn't set it is byte-identical to before (no masking of a real
    // missing bundled resource). See feedback P1-4.
    const resourceIssues = skillResourceIssues(record.body, skillDir, {
      repoRoot: sharedDirsRoot,
      sharedDirs,
      existsSync: ctx.existsSync,
      // Findings carry a line number the author is meant to OPEN, so give the
      // detector back the frontmatter it never saw (#206).
      lineOffset: record.linesBefore ?? "unknown",
    });
    // The lethal trifecta is a property of what a unit CAN do. For a SKILL that is
    // NOT its `allowed-tools:` — measured 2026-08-11, and documented by Claude Code
    // itself: that field PRE-APPROVES the tools it lists ("It does not restrict which
    // tools are available: every tool remains callable"), so a narrow list bounds
    // nothing. The one skill field measured to remove a tool from the pool is
    // `disallowed-tools:` (9 runs; it holds through the subagent boundary too). Read
    // that, and only that — see `skillTrifectaIssue` for the full measurement and for
    // why the two fence states are presented differently but graded the same.
    // Only a model-invocable skill can be hijacked by attacker content, so a
    // user-invoked one is excluded.
    const unit = skillUnit(ctx, skill, { skillDir, onDiskDir: source });
    // Inspect the RAW md (not the frontmatter-stripped body) so the unfenced
    // keys are visible. An entry of a shared file has no fence to miss.
    const fenceIssue =
      headerKind(record) === "absent" && skill.entry.id === undefined
        ? skillMissingFence(skill.text)
        : null;
    out.push({
      name: nameOf(skill),
      ...idField(skill),
      // Report the real on-disk path, not the synthetic materialize key (E1).
      path: skill.entry.path,
      hasDescription: Boolean(effectiveDesc && effectiveDesc.length >= 20),
      description: effectiveDesc?.trim(),
      userInvoked: record.userInvoked === true,
      resourceIssues,
      allowedTools: resolveAllowedTools(record.allowedTools ?? [], ctx.dialect),
      leftOut: skillLeftOut(
        { ...skill, fenceIssue },
        ctx.dialect.experimental_skillLoad,
      ),
      fenceIssue,
      ...unit,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The `(name, reported path, content)` triples `brokenSkillRefs` reads.
 *
 * 🔴 Built from the loaded file map's CANONICAL keys, NOT from `ScanSkill.path`.
 * That field is the REAL on-disk path (the E1 remap), and in the ordinary
 * published-plugin layout — `skills/foo/SKILL.md` — it is not a key of `files`
 * at all: the loader materializes those under `.claude/skills/foo/SKILL.md`.
 * Reading `files[skill.path]` therefore returned `undefined` for EVERY skill and
 * dropped it, so the check reported nothing on the layout plugins actually ship
 * in — including this repo's own. Measured 2026-08-11 on a two-skill fixture:
 * byte-identical content found 2 broken refs under `.claude/skills/` and 0 under
 * `skills/`. A silent no-op, which is the failure class this tool exists to
 * catch in other people's harnesses.
 *
 * The path is still remapped for the MESSAGE — a finding must name a file the
 * reader can open.
 */
export function skillRefSources(
  found: readonly ReadSurface<"skill">[],
): SkillRefSource[] {
  return found
    .map((s) => ({
      name: nameOf(s),
      ...placeOf(s.entry),
      // What the model reads of it, wherever its adapter took that from.
      content: [s.record.description ?? "", s.record.body].join("\n"),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Near-duplicate description pairs among the MODEL-INVOCABLE skills — the ones
 * that actually compete for auto-selection (a user-invoked skill is picked by
 * explicit command, so it can't collide). Uses the same effective-description
 * logic as `scanSkills` (frontmatter `description` ← first body paragraph), then
 * the NCD precision-proxy. See description-overlap.ts.
 */
function modelInvocableSkillSurfaces(
  found: readonly ReadSurface<"skill">[],
): DescribedSurface[] {
  return found.flatMap((skill): readonly DescribedSurface[] => {
    const description = effectiveDescription(skill.record);
    if (skill.record.userInvoked === true) return [];
    if (description === undefined || description.length < 20) return [];
    // The NAME alone does not identify a surface: `skills/x` and
    // `.claude/skills/x` are both called `x`, so the pair names its files.
    return [
      {
        name: nameOf(skill),
        description,
        where: skill.entry.path,
        ...idField(skill),
      },
    ];
  });
}

export function descriptionOverlapsFor(
  found: readonly ReadSurface<"skill">[],
): DescriptionOverlap[] {
  return findDescriptionOverlaps(modelInvocableSkillSurfaces(found));
}

/**
 * Model-invocable skills whose description is so long the trigger signal is
 * buried (heuristic proxy; degrades recall + precision). Same surfaces as the
 * overlap check. See skill-description-budget.ts.
 */
export function descriptionBudgetFor(
  found: readonly ReadSurface<"skill">[],
): DescriptionBudgetIssue[] {
  return findDescriptionBudgetIssues(modelInvocableSkillSurfaces(found));
}

/** Who runs the agent: the settings may start the session as it. */
const roleOf = (
  record: ReadSurface<"agent">["record"],
  sessionAgent: string | null | undefined,
): AgentRole =>
  record.name !== undefined && record.name === sessionAgent
    ? "main-session"
    : (record.role ?? "subagent");

export function scanAgents(
  found: readonly ReadSurface<"agent">[],
  dialect: HarnessDialect,
  declaredServers: readonly string[],
  // Source-mapping context (dogfood E1): the scan `root` + the loader's canonical
  // key → real on-disk path map, so a materialized agent reports its REAL path
  // instead of the synthetic `.claude/agents/…` key. Optional so a caller that
  // doesn't materialize (no sources) is unchanged — the canonical key is used.
  // `stamp`: how to judge testbud's stamp on a compiled agent (see
  // `SkillScanContext.stamp`); left off, no stamp is read.
  // `sessionAgent`: the agent the repository's settings start the session as.
  ctx?: {
    stamp?: StampCheck;
    sessionAgent?: string | null;
  },
): ScanAgent[] {
  const out: ScanAgent[] = [];
  for (const agent of found) {
    const { record } = agent;
    const tools = record.tools ?? null;
    // Whether that list came out of a block a strict loader REJECTS — see
    // `contractIsUnreadable`. Scoped to the trifecta (the Safety ring) on
    // purpose: the typo / MCP / disallowed-tools cross-references below are
    // DIAGNOSTICS, and dropping them on a malformed file would delete real
    // findings — moving the grade in the optimistic direction this fix exists to
    // stop. A salvage is too weak to earn a unit a clean bill of health; it is
    // plenty strong enough to convict.
    const contractUnreadable = headerDropped(record);
    // An inherits-all agent (no `tools:` line) grants access to every tool
    // including every side-effecting one — pass the wildcard sentinel so
    // effectSurface correctly classifies it as `"unrestricted"`.
    const surface = effectSurface(tools ?? ["*"], dialect);
    // Classify ONCE; the scored and advisory halves are two views of one result,
    // so they cannot disagree about what the vocabulary said.
    const vocabIssues = tools
      ? verifyToolContract(tools, dialect, roleOf(record, ctx?.sessionAgent))
      : [];
    const disallowed = record.disallowedTools ?? [];
    out.push({
      // The layout-scoped identity, NOT the basename — see `agentSurfaceName`
      // for why recursion makes a basename unsafe here. Identical to the
      // basename for a top-level agent, so no existing report moves.
      name: agent.loadedAs,
      ...idField(agent),
      path: agent.entry.path,
      tools,
      // Cross-reference the declared rail against the dialect catalog — the moat.
      // The SCORED half only: a tool the platform withholds unconditionally, or a
      // name one edit from a real one (no two real names are that close, so that
      // is a typo). Everything else the vocabulary has an opinion about goes to
      // `toolNotes` — surfaced, never graded. See core/vocabulary.ts.
      toolIssues: tools ? scoredIssues(vocabIssues) : [],
      // Advisory: a real tool the platform withholds only under a condition
      // testbud cannot see (`Agent` at the depth limit), and a name that is
      // simply not in our capture — which may mean the catalog is stale, not
      // that the contract is wrong.
      toolNotes: tools ? advisoryIssues(vocabIssues) : [],
      // The MCP half of the moat: an `mcp__server__tool` whose server isn't in the
      // plugin's declared set can't resolve. High-precision (gated on a declared
      // set, built-ins allowlisted, plugin-namespaced form skipped). See mcp-tool.ts.
      mcpToolIssues: tools
        ? verifyMcpToolServers(tools, declaredServers, dialect)
        : [],
      // The block-list mirror: a `disallowedTools:` entry that's a typo of a real
      // tool blocks nothing (close-typo only — high-precision). See tool-contract.ts.
      disallowedToolIssues: disallowedToolIssues(disallowed, dialect),
      purity: surface.purity,
      effectBuckets: {
        readOnly: surface.readOnly,
        sideEffecting: surface.sideEffecting,
        unknown: surface.unknown,
      },
      // The lethal trifecta: a subagent whose contract grants all three legs. An
      // inherits-all agent (no `tools:` line → tools === null) is the advisory
      // case — pass the wildcard sentinel so it's distinguished from an EXPLICIT
      // empty `tools: []` (zero tools → no trifecta). One detector, no drift.
      ...withStamp(
        agent.text,
        ctx?.stamp,
        TRIFECTA_DETECTORS.unit(tools ?? ["*"], dialect, {
          contractUnreadable,
          disallowed,
        }),
      ),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The root variables a planned hook file may be written against — a slice of `PluginLayout`. */
type RootTokens = Omit<HookLineHarness, "name">;

/** The harness's root variables, braced: what a planned file may start with. */
function rootTokenList(roots: RootTokens): readonly string[] {
  return [...roots.pluginRootTokens, ...(roots.projectRootTokens ?? [])];
}

/**
 * Where a planned file lives on disk. A root variable is its whole first
 * segment (the plan writes it that way), so it is replaced by the scanned root
 * — the same simplification `verify-plugin-guards` makes when it has no
 * explicit `cwd`: the plugin root and the project root are different
 * directories at run time, and a static scan has one. Anything else is
 * relative to that root.
 */
function hookFilePath(file: string, root: string, roots: RootTokens): string {
  const token = rootTokenList(roots).find((t) => file.startsWith(`${t}/`));
  return token === undefined
    ? resolve(root, file)
    : join(root, file.slice(token.length + 1));
}

/**
 * What one hook line is, read by identity — never by parsing it.
 *
 * - `compiled`: the line `compile` writes; `files` are what it needs on disk
 *   and `runs` what it runs (an author's program, or testbud's own wiring).
 * - `stale`: `compile`'s merge key assigns it to `ref`, but it is not the line
 *   `compile` writes for it.
 * - `hand-written`: anything else. testbud cannot tell what it runs.
 */
export type HookLine =
  | {
      readonly kind: "compiled";
      readonly files: readonly string[];
      readonly runs: HookLineRuns;
    }
  | { readonly kind: "stale"; readonly ref: string }
  | { readonly kind: "hand-written" };

/**
 * A line equal to a planned line — its command AND its failure policy — is
 * `compiled`, and its files are the plan's.
 * A line `compile`'s merge key assigns to one of this repo's hook sources but
 * that is not the planned line was edited, or compiled by another version:
 * `stale`. Anything else is `hand-written`.
 */
function readHookLine(
  { command, onFailure }: Pick<HookRegistration, "command" | "onFailure">,
  scan: Pick<HookScriptScan, "plan" | "root" | "layout">,
): HookLine {
  const { plan, root } = scan;
  // The failure policy is part of the identity: before it was a key, editing a
  // gate's `|| exit 2` ending changed the command and read as stale; deleting
  // or loosening its `onFailure` must too, or a gate fails open unreported.
  const planned = plan.lines.find(
    (l) => l.command === command && l.onFailure === onFailure,
  );
  if (planned !== undefined)
    return { kind: "compiled", files: planned.files, runs: planned.runs };
  const ref = plan.sources.find((r) =>
    commandNamesRef(
      command,
      [r],
      (w) => repoRef(w, root),
      scan.layout.projectRootTokens ?? [],
    ),
  );
  return ref === undefined ? { kind: "hand-written" } : { kind: "stale", ref };
}

/**
 * The harness a hook line is registered for: its name, the root variables its
 * lines are spelled with — a compiled line names its files through them, so
 * reading one harness's line with another's would call every file missing —
 * and where it carries a hook's failure policy, which decides whether a
 * compiled line ends in `|| exit N`.
 */
export type HookHarness = Pick<
  PluginLayout,
  | "name"
  | "pluginRootTokens"
  | "projectRootTokens"
  | "hookFailureWiring"
  | "experimental_hookShellTool"
  | "initRows"
>;

/** The harness of one inventory entry: what a line of it may be written against. */
export type HookLineHarness = Pick<
  PluginLayout,
  "name" | "pluginRootTokens" | "projectRootTokens"
>;

const lineHarness = (layout: HookHarness): HookLineHarness =>
  pick(layout, ["name", "pluginRootTokens", "projectRootTokens"]);

/** One hook registration, the harness that reads it, and what its line is. */
export interface HookInventoryEntry {
  readonly harness: HookLineHarness;
  /** Whose the line is: the project's own, or the plugin's the repository is. */
  readonly declaredBy: FolderScope;
  /** The config file the line is written in, relative to the scanned directory. */
  readonly file: string;
  readonly event: string;
  readonly command: string;
  readonly line: HookLine;
}

/**
 * EVERY hook line a repo registers, for EVERY declared harness, each read by
 * identity — the one answer to "which hooks exist". The printed `Hooks` block,
 * the inventory count, the empty-surface test and hook coverage are all read
 * from it, so none of them can keep a list of its own.
 *
 * 🔴 NOT THE LOADER'S CHOICE. `loadPlugin` keeps the one block a run executes;
 * built from that, the inventory would miss every other registered line.
 */
export type HookInventory = readonly HookInventoryEntry[];

/** One declared harness's hook blocks, and the scan its lines are read with. */
export interface HarnessHookRead {
  readonly blocks: readonly HookBlock[];
  readonly scan: Pick<HookScriptScan, "plan" | "root" | "layout">;
}

/**
 * Build the {@link HookInventory} from every declared harness's blocks. The
 * harnesses are taken in name order, so the inventory is a function of WHICH
 * harnesses are declared, never of the order they are listed in; a file two of
 * them read is one block, kept by the first. Blank lines are not hooks.
 */
export function hookInventory(
  reads: readonly HarnessHookRead[],
): HookInventory {
  return pipe(
    reads,
    sortBy((r) => r.scan.layout.name),
    flatMap((r) => r.blocks.map((block) => ({ block, scan: r.scan }))),
    uniqueBy((b) => b.block.file),
    flatMap(({ block, scan }) =>
      normalizeHooks(block.hooks)
        .filter((r) => r.command.trim() !== "")
        .map(
          (r): HookInventoryEntry => ({
            harness: lineHarness(scan.layout),
            declaredBy: block.declaredBy,
            file: block.file,
            event: r.event,
            command: r.command,
            line: readHookLine(r, scan),
          }),
        ),
    ),
  );
}

/**
 * The hook sources the repo's hook lines run, repo-relative and once each — the
 * hook surfaces coverage holds to a test. A compiled line's is the plan's; a
 * stale line's is the source `compile`'s merge key assigns it to (edited, but
 * still the author's program). A hand-written line contributes nothing:
 * testbud does not read what it runs, so its coverage is not measured.
 */
export function hookPrograms(inventory: HookInventory): readonly string[] {
  return pipe(
    inventory,
    flatMap((e) => programOf(e.line)),
    unique(),
    sortBy(identity()),
  );
}

/** The program one line runs, when testbud knows it — never a hand-written line's. */
function programOf(line: HookLine): readonly string[] {
  switch (line.kind) {
    case "compiled":
      return programRun(line.runs);
    case "stale":
      return [line.ref];
    case "hand-written":
      return [];
  }
}

/** An author's program, or nothing for testbud's own wiring. */
function programRun(runs: HookLineRuns): readonly string[] {
  switch (runs.kind) {
    case "program":
      return [runs.ref];
    case "testbud-wiring":
      return [];
  }
}

/** A word naming a path, as a repo-relative ref when it lies under `root`. */
function repoRef(word: string, root: string): string {
  const abs = resolve(root, word);
  const rel = relative(root, abs);
  return rel === "" || rel.startsWith("..") ? abs : rel;
}

/**
 * A hook line testbud did not write: no line `compile` would write, so testbud
 * cannot tell what it runs or whether it swallows its own failure.
 */
export interface HandWrittenHook {
  /** The config file the line is written in. */
  readonly file: string;
  readonly event: string;
  readonly command: string;
}

/**
 * A line testbud DID write that is now wrong: `compile`'s merge key says it
 * wires one of this repo's hook sources, but it is not the line `compile`
 * writes for it — edited by hand, or compiled by another version. A defect in
 * testbud's own wiring, so `hook-script-exists` reports it, and the cure is
 * stable: recompile.
 */
export interface StaleHook {
  /** The config file the line is written in. */
  readonly file: string;
  readonly event: string;
  readonly command: string;
  /** The hook source it wires. */
  readonly ref: string;
}

/** The `hand-written-hook` finding for one line. */
export function handWrittenHookMessage(hook: HandWrittenHook): string {
  return (
    `${hook.event} hook \`${hook.command}\`: testbud did not write this line, ` +
    "so it cannot check what it runs or whether it swallows its own failure. " +
    "Compile it with `testbud/hook` (docs/compiled-hooks.md); until then, " +
    "`testbud test` (`runHook`) checks it by running it, and " +
    "`<!-- testbud:file <path> -->` beside a rule that relies on its script " +
    "fails `lint` when the script is gone."
  );
}

/** What {@link scanHookScripts} needs to know about the engine it runs in. */
export interface HookScriptScan {
  /** The directory every root token and relative path resolves against. */
  readonly root: string;
  /** The harness whose lines this scan reads, and whose plan it holds. */
  readonly layout: HookHarness;
  readonly exists: (path: string) => boolean;
  /** The lines testbud would write here; see {@link HookLinePlan}. */
  readonly plan: HookLinePlan;
  /**
   * Whether this engine can see the file at all. The disk scan sees
   * everything; the file map is a GitHub fetch and never holds `node_modules`,
   * so there a dependency path absent from the map proves nothing.
   */
  readonly observable: (absPath: string) => boolean;
}

/** What the inventory says about lines testbud wrote, and lines it did not. */
export interface HookLineFindings {
  /** The files compiled lines need, and whether each is on disk. */
  readonly hooks: readonly ScanHook[];
  readonly handWritten: readonly HandWrittenHook[];
  readonly stale: readonly StaleHook[];
}

/**
 * The existence check and the two line lists, read off the inventory.
 *
 * 🔴 WHY THE RUNNER IS ON THE LIST. A compiled hook is
 * `node "$CLAUDE_PROJECT_DIR/node_modules/testbud/dist/cli.js" …`, and a reminder
 * fails open by design (`|| exit 0`, or `onFailure: "continue"`). So when the
 * runner is missing, MODULE_NOT_FOUND lets the session go on as if the reminder
 * had nothing to say, and only a path check catches it before a session does.
 * Measured 2026-10-11 on the testbud repository itself: both of its nudges
 * dead since #260, three weeks, every gate green — the runner was never checked
 * and the file it was wired in was never read (the repo is a plugin, and the
 * loader reads the manifest's hooks instead).
 *
 * Every list comes from every registration, a plugin's and the project's: each
 * runs for somebody.
 */
export function scanHookScripts(
  inventory: HookInventory,
  scan: Pick<HookScriptScan, "root" | "exists" | "observable">,
): HookLineFindings {
  const status = (script: string): HookStatus => {
    if (scan.exists(script)) return "ok";
    return scan.observable(script) ? "missing" : "not-observable";
  };
  const scripts = inventory.flatMap((e) =>
    (e.line.kind === "compiled" ? e.line.files : []).map((file): ScanHook => {
      const script = hookFilePath(file, scan.root, e.harness);
      return {
        command: e.command,
        script,
        status: status(script),
        event: e.event,
      };
    }),
  );
  // One entry per file; the first registration that names it keeps its event,
  // so a plugin's own hooks come before the project's.
  const hooks = scripts
    .filter((h, i) => scripts.findIndex((o) => o.script === h.script) === i)
    .sort((a, b) => a.script.localeCompare(b.script));
  const at = (e: HookInventoryEntry) => ({
    file: e.file,
    event: e.event,
    command: e.command,
  });
  return {
    hooks,
    handWritten: inventory.flatMap((e): readonly HandWrittenHook[] =>
      e.line.kind === "hand-written" ? [at(e)] : [],
    ),
    // testbud's own wiring, wherever it sits — like the files above.
    stale: inventory.flatMap((e): readonly StaleHook[] =>
      e.line.kind === "stale" ? [{ ...at(e), ref: e.line.ref }] : [],
    ),
  };
}

/** The scripts a compiled hook line needs and the disk lacks: that hook never runs. */
export const missingHooks = <H extends Pick<ScanHook, "status">>(
  hooks: readonly H[],
): readonly H[] => hooks.filter((h) => h.status === "missing");

/** Every compiled hook line that needs `script`, a path on disk. */
export const registrationsNeeding = (
  script: string,
  inventory: HookInventory,
  root: string,
): HookInventory =>
  inventory.filter(
    ({ line, harness }) =>
      line.kind === "compiled" &&
      line.files.some((file) => hookFilePath(file, root, harness) === script),
  );

/** True when `absPath` lies inside a `node_modules` directory. */
export function isDependencyPath(absPath: string): boolean {
  return absPath.split(/[\\/]/).includes("node_modules");
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * What becomes of an agent file that lacks a field, in words. The file is not
 * named here: whoever prints it knows which directory a path is read from.
 */
function agentIssue(
  { loadedAs }: Pick<ReadSurface<"agent">, "loadedAs">,
  load: AgentLoad,
): string {
  const lacking = load.lacks.map((field) => `\`${field}\``).join(" and no ");
  const without = `no ${lacking} in its frontmatter`;
  switch (load.kind) {
    case "left-out":
      return `missing required frontmatter: ${load.lacks.join(", ")}, so it won't register.`;
    case "unknown":
      return `${without}, and testbud does not know whether its harness needs that; add it to be sure.`;
    case "loads":
      return load.lacks.includes("name")
        ? `no \`name\` in its frontmatter, so it loads under its file name, as \`${loadedAs}\`; name and describe it, or move it out of the agents directory if it is documentation.`
        : `${without}; it loads all the same, with nothing that says when to use it. Describe it.`;
  }
}

/** Whose subagents are read: what a missing field means depends on it. */
interface AgentReader {
  readonly dialect: AgentFileDialect;
  /** The keys of the files that only a session in the project reads. */
  readonly projectOnly?: readonly string[];
}

const fieldsIssue =
  ({ dialect, projectOnly = [] }: AgentReader) =>
  (agent: ReadSurface<"agent">): readonly SubagentFieldsIssue[] => {
    const scope = projectOnly.includes(agent.key) ? "project" : "plugin";
    const load = agentLoad(agent.record, scope, dialect);
    const said = {
      path: agent.key,
      ...idField(agent),
      kind: "agent",
      missing: load.lacks,
      load: load.kind,
      message: agentIssue(agent, load),
    } as const;
    return load.lacks.length === 0 ? [] : [said];
  };

/**
 * The fields a subagent's file lacks, and what its harness does without them:
 * that depends on whose the file is (`./core/agent-files.ts`). Subagents only: a
 * SKILL.md falls back to its folder's name and its text.
 */
export const frontmatterIssuesFor = (
  found: readonly ReadSurface<"agent">[],
  reader: AgentReader,
): SubagentFieldsIssue[] =>
  found
    .flatMap(fieldsIssue(reader))
    .sort((a, b) => a.path.localeCompare(b.path));

// The canonical subagent `model:` aliases and `color:` enum (Claude Code). The
// model check skips a full/dated id (`claude-sonnet-4-5`) — that's a valid
// explicit form, not a typo — so only an alias misspelling is caught.
const MODEL_ALIASES = ["inherit", "sonnet", "opus", "haiku"];
const AGENT_COLORS = [
  "red",
  "blue",
  "green",
  "yellow",
  "purple",
  "orange",
  "pink",
  "cyan",
];

/**
 * Closest candidate by edit distance, ONLY when it's a high-confidence typo: the
 * value isn't already a candidate, and the nearest is within 2 edits. Returns
 * null otherwise — a far-off value is more likely an unknown-we-don't-know than a
 * typo (the high-precision discipline), so it's suppressed, not flagged.
 */
function closeCandidate(
  value: string,
  candidates: readonly string[],
): string | null {
  const v = value.toLowerCase();
  if (candidates.includes(v)) return null;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const c of candidates) {
    const dist = editDistance(v, c);
    if (dist < bestDistance) {
      bestDistance = dist;
      best = c;
    }
  }
  return bestDistance > 0 && bestDistance <= 2 ? best : null;
}

/**
 * Agent frontmatter VALUE validity — a `model:` or `color:` that's a close typo
 * of a real one. A bad `model:` goes to the provider as it is, and the agent
 * fails when no model has that name; a bad `color:` is ignored.
 * High-precision (close-typo only); a full/dated model id is left alone. Folded
 * into the `subagent-frontmatter` rule. Agents only (skills have no model/color).
 */
export function frontmatterValueIssuesFor(
  found: readonly ReadSurface<"agent">[],
): FrontmatterValueIssue[] {
  const out: FrontmatterValueIssue[] = [];
  for (const agent of found) {
    const { key: path, record: fm } = agent;
    // A model id with a digit/hyphen is an explicit form, not an alias typo.
    if (fm.model && !/[0-9-]/.test(fm.model)) {
      const near = closeCandidate(fm.model, MODEL_ALIASES);
      if (near) {
        out.push({
          path,
          ...idField(agent),
          field: "model",
          value: fm.model,
          suggestion: near,
          message: `model "${fm.model}" is not a known alias, so the harness asks the provider for a model of that name and the agent fails when there is none. Did you mean "${near}"?`,
        });
      }
    }
    if (fm.color) {
      const near = closeCandidate(fm.color, AGENT_COLORS);
      if (near) {
        out.push({
          path,
          ...idField(agent),
          field: "color",
          value: fm.color,
          suggestion: near,
          message: `color "${fm.color}" is not a valid color, so it's ignored. Did you mean "${near}"?`,
        });
      }
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** The dialect facts the `frontmatter-valid` check reads: the harness's name and how it loads a block. */
export type HarnessFrontmatterDialect = Pick<
  HarnessDialect,
  "name" | "experimental_frontmatterLoad"
>;

/**
 * Frontmatter that EXISTS but isn't valid YAML — the `frontmatter-valid` signal,
 * split by what the HARNESS does with it (#1108), because the two are different
 * defects:
 *
 * - `dropped`: the harness ignores every field, so the file runs without its
 *   name, description or tool contract.
 * - `loaded-lenient`: a strict YAML parser rejects it but the harness reads it
 *   with every field (Claude Code re-reads such a block after quoting values),
 *   so only other tools that parse the file are affected. A warning, never more.
 *
 * Skills and agents are judged by the dialect. A rule file (`.claude/rules/*.md`,
 * whose `paths:` scopes it) is judged strictly: no probe has shown how the
 * harness reads a rule's broken block, and the instruction chain reads its
 * `paths:` strictly too, so a strict-invalid rule reads as dropped.
 */
export function malformedFrontmatterFor(
  units: readonly ReadSurface<"skill" | "agent">[],
  rules: Readonly<Record<string, string>>,
  dialect: HarnessFrontmatterDialect,
): FrontmatterParseIssue[] {
  // Rules join skills + agents here: `.claude/rules/*.md` carries a `paths:`
  // frontmatter key that SCOPES the instruction, so unparseable YAML there
  // silently changes which files the rule applies to (#175.3). A rule is not a
  // surface with a record, so its text is read here.
  const read = [
    ...units.map((u) => ({
      at: { path: u.key, ...idField(u) },
      label: labelOf(u),
      header: u.record.header,
    })),
    ...Object.entries(rules).map(([path, text]) => ({
      at: { path },
      label: path,
      header: loadFrontmatter(text, {}),
    })),
  ];
  return read
    .flatMap(({ at, label, header }) => {
      const issue = parseIssueOf({ at, label }, header, dialect.name);
      return issue === null ? [] : [issue];
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** The `frontmatter-valid` finding for one verdict, or null when the block parses. */
function parseIssueOf(
  { at, label }: { readonly at: SurfacePlace; readonly label: string },
  verdict: SurfaceHeader | LoadVerdict = { kind: "loaded" },
  harness: string,
): FrontmatterParseIssue | null {
  switch (verdict.kind) {
    case "absent":
    case "loaded":
    case "loaded-strict":
      return null;
    case "loaded-lenient": {
      const { strictError } = verdict;
      const message = `${label}: strict YAML parsers reject this frontmatter (${strictError}); ${harness} reads it, other tools may not; quoting the value makes it valid YAML.`;
      return { kind: "loaded-lenient", ...at, strictError, message };
    }
    case "dropped": {
      const message = `${label}: frontmatter is not valid YAML; fields may not parse as intended (a colon, quote, or bracket likely needs escaping/quoting).`;
      return { kind: "dropped", ...at, message };
    }
    default:
      return assertNever(verdict);
  }
}

/**
 * Skill-metadata RECOMMENDATION (not a correctness check): a `SKILL.md` loads
 * fine without frontmatter (`name` ← dir, `description` ← first body paragraph),
 * but relying on those fallbacks is fragile — the dir name may be unclear and the
 * first paragraph is often a heading or boilerplate, making a weak trigger
 * surface. Best practice is an EXPLICIT `name` + `description`. Flags skills
 * missing either; surfaced as a soft note in scan (NOT a structural defect, NOT
 * scored) and gated by the `skill-frontmatter` lint rule (warn by default).
 */
export function skillMetaIssuesFor(
  found: readonly ReadSurface<"skill">[],
): FrontmatterIssue[] {
  const out: FrontmatterIssue[] = [];
  for (const skill of found) {
    const { key: path, record: fm } = skill;
    const missing: ("name" | "description")[] = [];
    if (!fm.name) missing.push("name");
    if (!fm.description) missing.push("description");
    if (missing.length === 0) continue;
    out.push({
      path,
      ...idField(skill),
      kind: "skill",
      missing,
      message: `no explicit frontmatter ${missing.join(" / ")}`,
    });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Flatten the per-surface lethal-trifecta and skill-fence findings into the
 * path-tagged report lists the `audit` report AND the lint rules both consume
 * (one detector, no drift).
 * Shared by the disk scan and the browser twin, and keyed by the report's own
 * field names, so both engines spread the same lists.
 */
export function collectSurfaceFindings(
  agents: readonly ScanAgent[],
  skills: readonly ScanSkill[],
): Pick<HarnessScan, "trifectaFindings" | "skillFenceIssues"> {
  const trifectaFindings: ScanTrifectaFinding[] = [];
  for (const a of agents) {
    if (a.trifecta) {
      trifectaFindings.push({
        ...placeOf(a),
        kind: "subagent",
        name: a.name,
        finding: a.trifecta,
      });
    }
  }
  for (const s of skills) {
    if (s.trifecta) {
      trifectaFindings.push({
        ...placeOf(s),
        kind: "skill",
        name: s.name,
        finding: s.trifecta,
      });
    }
  }
  const skillFenceIssues: ScanSkillFenceFinding[] = skills.flatMap((s) =>
    s.fenceIssue ? [{ path: s.path, name: s.name, finding: s.fenceIssue }] : [],
  );
  return { trifectaFindings, skillFenceIssues };
}

/**
 * Build the subagent delegation graph and flag a lethal trifecta that EMERGES
 * across an edge (own ∪ delegated-to capability) though no single unit trips it.
 *
 * Edge source (deterministic, audit-available): a subagent that lists the `Task`
 * tool can dispatch any sibling subagent, so it `delegatesTo` every OTHER agent.
 * An inherits-all agent (`tools === null`) carries the wildcard, which the
 * detector's FP-safe guard skips (that maximal-blast case is the per-unit
 * advisory's job). One detector, no drift. (Richer edge sources — a typed
 * railway's `delegate()` chain, a Flue subagent inheritance tree — plug in here.)
 */
export function collectDelegationTrifecta(
  agents: readonly ScanAgent[],
  dialect: HarnessDialect,
): ScanDelegationFinding[] {
  const allNames = agents.map((a) => a.name);
  const nodes: CapabilityNode[] = agents.map((a) => {
    const canDispatch =
      a.tools === null ||
      // TODO(#1559): the dialect says which tools start an agent; `Agent` is missed here.
      a.tools.some((t) => t === "Task" || t.startsWith("Task("));
    return {
      name: a.name,
      kind: "agent",
      tools: a.tools ?? ["*"],
      delegatesTo: canDispatch ? allNames.filter((n) => n !== a.name) : [],
    };
  });
  // 🔴 A NAME IS NOT AN IDENTITY HERE, and this map used to assume it was.
  // `new Map(agents.map((a) => [a.name, a.path]))` keeps the LAST entry for a
  // repeated key, so when the same agent name exists in two discovery scopes —
  // `agents/foo.md` and `.claude/agents/foo.md`, which Claude registers in
  // DIFFERENT namespaces — a finding about the first was reported against the
  // second's file. A lethal-trifecta finding that names the wrong file is worse
  // than one that names none: it sends the reader to audit innocent code and
  // leaves the real surface unexamined.
  //
  // Until identity is scope-qualified through the whole delegation pipeline (the
  // proper fix, and a larger one — `finding.name` itself carries only the bare
  // name), an ambiguous name resolves to NO path rather than to an arbitrary one.
  // Nothing changes for the overwhelmingly common case of distinct names.
  const placeByName = new Map<string, SurfacePlace>();
  const ambiguous = new Set<string>();
  for (const a of agents) {
    if (placeByName.has(a.name)) ambiguous.add(a.name);
    else placeByName.set(a.name, placeOf(a));
  }
  return delegationTrifectaIssues(nodes, dialect).map((finding) => ({
    ...((ambiguous.has(finding.name)
      ? undefined
      : placeByName.get(finding.name)) ?? { path: "" }),
    finding,
  }));
}

/**
 * Build `hookBlockIssues` entries PER REGISTRATION — so a hook registered under
 * several events is inspected under EACH. A compiled line's planned files that
 * are on disk are inspected; any other line is inspected as its command text
 * (scriptPath null): testbud does not read a hand-written line to find a script.
 */
export function collectHookBlockEntries(
  regs: readonly HookRegistration[],
  scan: Pick<HookScriptScan, "root" | "layout" | "exists" | "plan">,
): HookScriptEntry[] {
  return regs.flatMap((reg): HookScriptEntry[] => {
    const { event, command } = reg;
    const line = readHookLine(reg, scan);
    const files = (line.kind === "compiled" ? line.files : [])
      .map((f) => hookFilePath(f, scan.root, scan.layout))
      .filter(scan.exists);
    return files.length > 0
      ? files.map((scriptPath) => ({ event, command, scriptPath }))
      : [{ event, command, scriptPath: null }];
  });
}

/**
 * The (event, matcher) pairs of the hook registrations read from `path`, each
 * tagged with that file. One pair per (event, matcher, file): a matcher
 * written twice in one file is one entry, and the same matcher in two files
 * is two.
 */
export function collectHookMatchers(
  regs: readonly HookRegistration[],
  path: string,
): HookMatcherEntry[] {
  const seen = new Set<string>();
  const out: HookMatcherEntry[] = [];
  for (const { event, matcher } of regs) {
    if (matcher === null) continue;
    const key = JSON.stringify([event, matcher, path]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, event, matcher });
  }
  return out;
}

/** Tally how many scanned agents fall into each purity rung (effectSurface). */
export function summarizePurity(agents: readonly ScanAgent[]): {
  pure: number;
  bounded: number;
  unrestricted: number;
} {
  return agents.reduce(
    (acc, a) => {
      acc[a.purity]++;
      return acc;
    },
    { pure: 0, bounded: 0, unrestricted: 0 },
  );
}

// ---------------------------------------------------------------------------
// Vocabulary notes — the advisory half of the findings
// ---------------------------------------------------------------------------
// These live HERE, not in scan.ts, because both engines produce them and only
// this module is node-free. Importing them from scan.ts pulled the node-only
// graph (down to `@ast-grep/napi`'s native .node binding) into the browser
// bundle and broke the site build — the gate that owns this invariant.

/**
 * Gather the advisory half of the vocabulary findings for the report. Kept in
 * one place so hook events and subagent tools present identically — the two used
 * to answer the same question with different policies.
 */
export function collectVocabularyNotes(
  hookEventIssues: readonly HookEventIssue[],
  agents: readonly ScanAgent[],
): VocabularyNote[] {
  return [
    ...advisoryIssues(hookEventIssues).map((i) => ({
      where: `hook event "${i.event}"`,
      message: i.message,
      ...(i.verdict === "unrecognised" && i.suggestion === null
        ? { unknownEvent: i.event }
        : {}),
    })),
    ...agents.flatMap((a) => groupAgentToolNotes(a)),
  ];
}

/**
 * One agent's advisory tool notes, with the `conditional` ones GROUPED by the
 * condition they share. A delegating subagent legitimately declares eight
 * foreground-only tools; printing the same sentence eight times is noise, and
 * noise is what this whole change exists to stop producing. Unrecognised names
 * stay one-per-tool — each carries its own did-you-mean.
 */
/** The note's tool as data, when the note is about one retired or unknown name. */
function noteTerm(
  agent: ScanAgent,
  i: ToolIssue,
): Pick<VocabularyNote, "term"> {
  if (i.verdict !== "retired" && i.verdict !== "unrecognised") return {};
  const term: VocabularyNoteTerm = {
    unit: agent.name,
    tool: i.tool,
    verdict: i.verdict,
    ...(i.replacedBy !== undefined ? { replacedBy: i.replacedBy } : {}),
  };
  return { term };
}

function groupAgentToolNotes(agent: ScanAgent): VocabularyNote[] {
  const notes = advisoryIssues(agent.toolNotes ?? []);
  const byCondition = new Map<string, string[]>();
  const out: VocabularyNote[] = [];
  for (const i of notes) {
    if (i.verdict === "conditional" && i.condition !== undefined) {
      const at = byCondition.get(i.condition) ?? [];
      at.push(i.tool);
      byCondition.set(i.condition, at);
      continue;
    }
    out.push({ where: agent.path, message: i.message, ...noteTerm(agent, i) });
  }
  for (const [condition, tools] of byCondition)
    out.push({
      where: agent.path,
      message:
        `${tools.join(", ")} ${tools.length === 1 ? "is a real tool" : "are real tools"}, ` +
        `but the platform removes ${tools.length === 1 ? "it" : "them"} ${condition}. ` +
        `testbud cannot see that condition from the file, so this is a note, not a defect.`,
    });
  return out;
}
