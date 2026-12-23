/**
 * What `--plugin-dir` receives for a run that installs skills: a plugin as-is,
 * a loose `<name>/SKILL.md` dir packaged into a throwaway plugin, either one
 * with its skill bodies stubbed, or merged with an install set
 * (`resolveSkillInstall`); and what a plugin dir installs (`pluginSkills`).
 * Shared by the audit's trigger tier (`./eval.ts`) and
 * the eval kit (`./eval-kit-tree.ts`, `./eval-kit-inputs.ts`).
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import { join, resolve } from "node:path";

import { stubSkillBody } from "./core/eval-skill-files.js";
import { LOOSE_SKILLS_NAMESPACE } from "./core/run-setup.js";
import { makeTmpDir } from "./core/tmp-root.js";

/**
 * Is this directory entry a skill DIRECTORY — following a symlink to one?
 *
 * 🔴 `Dirent.isDirectory()` describes the ENTRY, not its target: for a symlink
 * pointing at a directory it is FALSE. Skipping on it therefore skips symlinked
 * skills entirely, and the failure is silent and misreads as a finding — the skill
 * never enters the temp install, so nothing fires on any prompt and the run reports
 * 0% recall plus a competing-skill count short by however many were linked. The
 * tool then says "usually SETUP, not the description", which is true and useless,
 * because the setup it means is its own.
 *
 * A symlinked skills tree is not exotic: it is what a consumer gets when skills are
 * distributed as an npm package and linked into `.claude/skills/`, which is exactly
 * how a package publishes them.
 *
 * `statSync` follows the link, so it answers about the TARGET. A dangling link
 * throws, and that is not-a-skill-dir — the same answer the `SKILL.md` check
 * downstream would give it, one step earlier and without an exception escaping.
 */
export function isSkillDirEntry(parent: string, entry: Dirent): boolean {
  if (entry.isDirectory()) return true;
  if (!entry.isSymbolicLink()) return false;
  try {
    return statSync(join(parent, entry.name)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Package loose `<skillsDir>/<name>/SKILL.md` skills into a throwaway plugin dir
 * that `claude --plugin-dir` accepts — so repo-local skills (e.g. `.claude/skills`)
 * can be trigger-tested without hand-rolling a `plugin.json`. Writes a minimal
 * `.claude-plugin/plugin.json` and copies each `<name>/` (recursively, so
 * `references/` etc. come along) under `skills/<name>/`. Returns the temp plugin
 * dir; the caller removes it (`measureTriggerRate` does). Throws if the directory
 * is missing or holds no `<name>/SKILL.md`.
 */
export function packageSkillsDir(
  skillsDir: string,
  opts: { name?: string; stub?: boolean } = {},
): string {
  const abs = resolve(skillsDir);
  if (!existsSync(abs))
    throw new Error(`skillsDir not found: ${skillsDir} (resolved ${abs})`);
  const root = makeTmpDir("skills");
  mkdirSync(join(root, ".claude-plugin"), { recursive: true });
  writeFileSync(
    join(root, ".claude-plugin", "plugin.json"),
    JSON.stringify(
      { name: opts.name ?? LOOSE_SKILLS_NAMESPACE, version: "0.0.0" },
      null,
      2,
    ),
  );
  const skillsOut = join(root, "skills");
  mkdirSync(skillsOut, { recursive: true });
  let copied = 0;
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (!isSkillDirEntry(abs, entry)) continue;
    const srcSkill = join(abs, entry.name, "SKILL.md");
    if (!existsSync(srcSkill)) continue;
    const destDir = join(skillsOut, entry.name);
    if (opts.stub) {
      // Frontmatter-only: keep the trigger surface (name + description), drop the
      // body so a selected skill stops instead of running its procedure.
      mkdirSync(destDir, { recursive: true });
      writeFileSync(
        join(destDir, "SKILL.md"),
        stubSkillBody(readFileSync(srcSkill, "utf-8")),
      );
    } else {
      cpSync(join(abs, entry.name), destDir, { recursive: true });
    }
    copied++;
  }
  if (copied === 0) {
    rmSync(root, { recursive: true, force: true });
    throw new Error(`No <name>/SKILL.md skills found under ${skillsDir}`);
  }
  return root;
}

/** The skills directory inside a plugin (`skills/` or `.claude/skills/`). */
function skillsDirOf(pluginDir: string): string {
  const direct = join(pluginDir, "skills");
  if (existsSync(direct)) return direct;
  return join(pluginDir, ".claude", "skills");
}

/**
 * Give `pluginCopy`, a copy made for one run, a `skills/` where it has none:
 * a link to `home`, the folder the harness keeps a project's skills in, so a
 * project named as a plugin hands its skills to every harness. Claude Code
 * loads none of a plugin's `.claude/skills` by itself.
 */
export function linkSkills(pluginCopy: string, home: string): void {
  const direct = join(pluginCopy, "skills");
  if (!existsSync(direct) && existsSync(join(pluginCopy, home)))
    symlinkSync(home, direct);
}

/** A plugin's declared name (from `.claude-plugin/plugin.json`), for the skill
 * id the `fired` predicate matches (`<name>:<skill>`). */
export function pluginName(pluginDir: string): string | undefined {
  const manifest = join(pluginDir, ".claude-plugin", "plugin.json");
  try {
    return (JSON.parse(readFileSync(manifest, "utf-8")) as { name?: string })
      .name;
  } catch {
    return undefined;
  }
}

/**
 * Build a throwaway plugin dir mirroring `pluginDir`'s skills with their BODIES
 * stripped (frontmatter kept) — the trigger surface a description/firing check
 * needs, without paying to run each skill's procedure. Keeps the original plugin
 * NAME so `<name>:<skill>` ids still match. The caller removes the returned dir.
 * See {@link stubSkillBody} for why the body is irrelevant to selection.
 */
export function stubbedPluginDir(pluginDir: string): string {
  return packageSkillsDir(skillsDirOf(pluginDir), {
    stub: true,
    name: pluginName(pluginDir),
  });
}

/**
 * Resolve the effective `--plugin-dir` for a trigger run: a caller's `pluginDir`
 * as-is, or a throwaway package built from a loose `skillsDir`. Exactly one must
 * be set. `packaged` is present only when testbud built it, so the caller knows
 * to remove it afterward.
 */
/** The dir holding `<name>/SKILL.md` for a source that may be a plugin (`skills/`
 *  or `.claude/skills/`) or already a loose skills dir. */
function collectSkillsSource(dir: string): string {
  const abs = resolve(dir);
  const pluginSkills = join(abs, "skills");
  if (existsSync(pluginSkills)) return pluginSkills;
  const ccSkills = join(abs, ".claude", "skills");
  if (existsSync(ccSkills)) return ccSkills;
  return abs;
}

/**
 * Copy each `<name>/SKILL.md` skill from `src` into `skillsOut` (stubbing the body
 * when asked); skip a skill whose name is already `present` so the under-test
 * skill wins a collision. Returns how many were newly copied.
 */
function copySkillsInto(
  src: string,
  skillsOut: string,
  stub: boolean,
  present: Set<string>,
): number {
  const abs = resolve(src);
  if (!existsSync(abs))
    throw new Error(`installSet source not found: ${src} (resolved ${abs})`);
  let copied = 0;
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (!isSkillDirEntry(abs, entry) || present.has(entry.name)) continue;
    const srcSkill = join(abs, entry.name, "SKILL.md");
    if (!existsSync(srcSkill)) continue;
    const destDir = join(skillsOut, entry.name);
    if (stub) {
      mkdirSync(destDir, { recursive: true });
      writeFileSync(
        join(destDir, "SKILL.md"),
        stubSkillBody(readFileSync(srcSkill, "utf-8")),
      );
    } else {
      cpSync(join(abs, entry.name), destDir, { recursive: true });
    }
    present.add(entry.name);
    copied++;
  }
  return copied;
}

/**
 * Build a combined plugin: the under-test skills PLUS every `installSet` source's
 * skills, so the skill-under-test competes for selection as in the real harness.
 * Named after the under-test plugin so `<name>:<skill>` ids still match; the
 * under-test skills win a name collision. Returns the dir + `added` = how many
 * installSet skills were merged in (excludes collisions). The report's
 * `competitors` is derived separately from the FULL pool (see `countSkills`), so
 * sibling skills already in the under-test source count too. Caller removes the
 * dir. Pure (filesystem only).
 */
export function packageInstallSet(opts: {
  underTestSrc: string;
  name: string;
  installSet: readonly string[];
  stub: boolean;
}): { dir: string; added: number } {
  const root = makeTmpDir("harness");
  try {
    mkdirSync(join(root, ".claude-plugin"), { recursive: true });
    writeFileSync(
      join(root, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: opts.name, version: "0.0.0" }, null, 2),
    );
    const skillsOut = join(root, "skills");
    mkdirSync(skillsOut, { recursive: true });
    const present = new Set<string>();
    const underTest = copySkillsInto(
      opts.underTestSrc,
      skillsOut,
      opts.stub,
      present,
    );
    if (underTest === 0)
      throw new Error(
        `No <name>/SKILL.md skills under the skill-under-test source ${opts.underTestSrc}`,
      );
    let added = 0;
    for (const src of opts.installSet)
      added += copySkillsInto(
        collectSkillsSource(src),
        skillsOut,
        opts.stub,
        present,
      );
    return { dir: root, added };
  } catch (e) {
    rmSync(root, { recursive: true, force: true }); // don't leak the temp dir
    throw e;
  }
}

// ---------------------------------------------------------------------------
// The install source — the ONE place that decides what `--plugin-dir` receives.
//
// Every runner that installs skills accepts the same two fields —
// `pluginDir` (a complete plugin, used as-is or re-packaged with stubbed bodies)
// and `skillsDir` (a loose `<name>/SKILL.md` dir, packaged into a throwaway
// plugin) — and they all resolve through `resolveSkillInstall`. Before this
// existed each runner re-derived the rule for itself, and the one written last
// was the only one that knew about loose dirs (issue #307).
// ---------------------------------------------------------------------------

/** The plugin name a packaged loose skills dir installs under, in a test and an eval alike. */
export { LOOSE_SKILLS_NAMESPACE };

/** Where the skills come from: a complete plugin, or a loose skills dir. */
export interface SkillSource {
  readonly pluginDir?: string;
  readonly skillsDir?: string;
}

/** A source resolved to something `--plugin-dir` accepts. */
export interface ResolvedInstall {
  /** The dir to install; undefined when the source names nothing. */
  readonly pluginDir?: string;
  /** Set iff testbud BUILT `pluginDir` and the caller must remove it. */
  readonly packaged?: string;
  /** The `<namespace>` in the `<namespace>:<skill>` ids the install reports. */
  readonly namespace?: string;
}

/**
 * The plugin namespace a source's skills install under — the `<plugin>` half of
 * the `<plugin>:<skill>` id `skill()` / `check.skill` match. A loose dir gets
 * the packager's name; a plugin its declared name, falling back to the same
 * synthetic one when its manifest has none. Pure (reads the manifest only).
 */
function installNamespace(src: SkillSource): string | undefined {
  if (src.skillsDir) return LOOSE_SKILLS_NAMESPACE;
  if (src.pluginDir) return pluginName(src.pluginDir) ?? LOOSE_SKILLS_NAMESPACE;
  return undefined;
}

/**
 * Resolve a {@link SkillSource} to a concrete plugin dir. `stub` strips skill
 * bodies (frontmatter kept) into a throwaway; `installSet` merges competitor
 * skills in (the whole-harness tier, `measureTriggerRate` only). Exactly one of
 * `pluginDir` / `skillsDir` may be set; neither resolves to nothing installed —
 * the caller decides whether that is legal (a run request: yes; a trigger run: no).
 */
export function resolveSkillInstall(
  src: SkillSource,
  opts: { caller: string; stub: boolean; installSet?: readonly string[] },
): ResolvedInstall {
  if (src.pluginDir && src.skillsDir)
    throw new Error(
      `${opts.caller}: set \`pluginDir\` OR \`skillsDir\`, not both.`,
    );
  const namespace = installNamespace(src);
  if (namespace === undefined) return {};
  const installSet = opts.installSet ?? [];
  if (installSet.length > 0) {
    // Whole-harness tier: merge the under-test skills with the install set so
    // selection is competitive (the realistic, differentiated measurement).
    const { dir } = packageInstallSet({
      underTestSrc: src.skillsDir ?? skillsDirOf(src.pluginDir as string),
      name: namespace,
      installSet,
      stub: opts.stub,
    });
    return { pluginDir: dir, packaged: dir, namespace };
  }
  if (src.skillsDir) {
    const dir = packageSkillsDir(src.skillsDir, { stub: opts.stub });
    return { pluginDir: dir, packaged: dir, namespace };
  }
  // A real plugin: as-is, or re-packaged from its skills/ with bodies stripped —
  // keeping the original plugin NAME so `<name>:<skill>` still matches.
  const pluginDir = src.pluginDir as string;
  if (!opts.stub) return { pluginDir, namespace };
  const dir = stubbedPluginDir(pluginDir);
  return { pluginDir: dir, packaged: dir, namespace };
}

/** The first of `paths` with nothing at it, or undefined. */
export const firstMissing = (paths: readonly string[]): string | undefined =>
  paths.find((path) => !existsSync(path));

/** The names of the `<name>/SKILL.md` skills directly in `dir`; none where there is no such dir. */
export const skillNamesIn = (dir: string): readonly string[] =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter(
          (e) =>
            isSkillDirEntry(dir, e) &&
            existsSync(join(dir, e.name, "SKILL.md")),
        )
        .map((e) => e.name)
    : [];

/**
 * What a plugin dir installs: the namespace its skill ids carry and the names
 * of its `<name>/SKILL.md` skills.
 */
export interface PluginSkills {
  readonly namespace: string;
  readonly skills: readonly string[];
}

/** What `pluginDir` installs, read as an install reads it. */
export function pluginSkills(pluginDir: string): PluginSkills {
  return {
    namespace: pluginName(pluginDir) ?? LOOSE_SKILLS_NAMESPACE,
    skills: skillNamesIn(skillsDirOf(pluginDir)),
  };
}
