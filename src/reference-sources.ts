/**
 * WHICH FILES the dead-reference detector reads, and with what — assembled once
 * from what the scan already loaded, so both scan engines (`scanPlugin` on disk,
 * `scanFiles` in the browser) hand `deadReferences` the same sources
 * (one-detector-no-drift).
 *
 * The files are the ones the harness ADAPTER returned, never a file name spelled
 * here: the instruction files its chain loads (either view — this working copy's
 * and a teammate's checkout), each folder's own instruction file the harness
 * loads on demand (when the caller walked them), and the skills, subagents and
 * commands its layout classifies. A folder file under a vendored, fixture or
 * build directory is not the repository's own instruction and is not read. A surface file is reported by its real path, not the loader's
 * materialized key, so a finding opens the file the author edits.
 *
 * An instruction file (the root's, a folder's) is marked as this repository's
 * own (`reach: "repository"`); a skill, subagent or command is not, since a
 * plugin carries it into other repositories.
 *
 * A skill brings two things more: its own directory, a base its paths may be
 * relative to, and the tokens `skill-resource-resolves` already reports for it,
 * which this check then leaves alone — one reference, at most one finding.
 */
import { frontmatterBody } from "./core/frontmatter-read.js";
import type { InstructionViews } from "./core/instruction-chain.js";
import type { ReferenceSource } from "./core/instruction-references.js";
import { isUnderOutputDir } from "./core/reference-shape.js";
import { FOREIGN_TREE_DIRS } from "./core/reference-walk.js";
import type { ReadSurface, ReadSurfaces } from "./core/read-surface.js";

/** A scanned skill, as far as this module reads it. */
export interface SkillWithResources {
  /** Repo-relative path of the SKILL.md. */
  readonly path: string;
  readonly id?: string;
  readonly resourceIssues: readonly { readonly ref: string }[];
}

/** What the sources are assembled from. */
export interface ReferenceSourceInput {
  /** Every skill, agent and command the scan read. */
  readonly surfaces: ReadSurfaces;
  /** The bounded instruction files, repo-relative path → text. */
  readonly instructionFiles: Readonly<Record<string, string>>;
  readonly views: InstructionViews;
  readonly skills: readonly SkillWithResources[];
  /**
   * Each folder's own instruction file, repo-relative path → text — what the
   * harness loads the first time the agent reads a file in that folder. Absent
   * when the caller did not walk them.
   */
  readonly folderFiles?: Readonly<Record<string, string>>;
}

/**
 * Whether a folder file sits under a build directory or another project's
 * tree: the same {@link FOREIGN_TREE_DIRS} the suffix-match walk skips.
 */
export function isNotOwn(path: string): boolean {
  return (
    isUnderOutputDir(path) ||
    path
      .split("/")
      .slice(0, -1)
      .some((d) => FOREIGN_TREE_DIRS.has(d))
  );
}

/**
 * The text with its leading frontmatter blanked rather than cut, so every line
 * keeps its number: YAML is not prose, and markdown would read its closing
 * `---` as a heading underline.
 */
function bodyKeepingLines(text: string): string {
  const body = frontmatterBody(text);
  const head = text.slice(0, text.length - body.length);
  return "\n".repeat(head.split("\n").length - 1) + body;
}

/**
 * An instruction file of this repository as a source: it describes this
 * repository only, unlike a skill a plugin ships into others.
 */
const ownSource = (path: string, text: string): ReferenceSource => ({
  path,
  text: bodyKeepingLines(text),
  reach: "repository",
});

/** The instruction files either view of the chain loads, each once. */
function instructionSources(
  input: ReferenceSourceInput,
): readonly ReferenceSource[] {
  const loaded = new Set(
    [...input.views.effective.loaded, ...input.views.committed.loaded].map(
      (l) => l.path,
    ),
  );
  return Object.entries(input.instructionFiles)
    .filter(([path]) => loaded.has(path))
    .map(([path, text]) => ownSource(path, text));
}

/** The folder files the launch read did not already cover, the repository's own only. */
function folderSources(
  input: ReferenceSourceInput,
): readonly ReferenceSource[] {
  return Object.entries(input.folderFiles ?? {})
    .filter(([path]) => !(path in input.instructionFiles))
    .filter(([path]) => !isNotOwn(path))
    .map(([path, text]) => ownSource(path, text));
}

/** One surface as a source: its body, on the lines it has in its file. */
const surfaceSource = ({
  key,
  entry,
  record,
}: ReadSurface): ReferenceSource => ({
  // A file linked in from outside the repository is named as the harness keys it.
  path: entry.path.startsWith("/") ? key : entry.path,
  ...(entry.id === undefined ? {} : { id: entry.id }),
  ...(record.linesBefore === undefined ? { linesUnknown: true } : {}),
  text: "\n".repeat(record.linesBefore ?? 0) + record.body,
});

/** A skill brings its own directory and the tokens its own check reports. */
function skillSource(
  read: ReadSurface<"skill">,
  skills: readonly SkillWithResources[],
): ReferenceSource {
  const base = surfaceSource(read);
  const skill = skills.find(
    (s) => s.path === base.path && s.id === read.entry.id,
  );
  const slash = base.path.lastIndexOf("/");
  return {
    ...base,
    roots: slash === -1 ? [] : [base.path.slice(0, slash)],
    owned: new Set(skill?.resourceIssues.map((f) => f.ref) ?? []),
  };
}

/** Every file the dead-reference detector reads, instruction files first. */
export function referenceSources(
  input: ReferenceSourceInput,
): readonly ReferenceSource[] {
  const { skill, agent, command } = input.surfaces;
  const surfaces = [
    ...skill.map((s) => skillSource(s, input.skills)),
    ...[...agent, ...command].map(surfaceSource),
  ];
  return [...instructionSources(input), ...folderSources(input), ...surfaces];
}

/**
 * The folder files outside every nested bundle in `nested` (its directories,
 * relative to the walked root). A bundle scored in the same run reads its own
 * folder files, so the walk from the root above it must not read them again:
 * one dead link, one finding.
 */
export function outsideBundles(
  files: Readonly<Record<string, string>>,
  nested: readonly string[],
): Readonly<Record<string, string>> {
  const under = (path: string): boolean =>
    nested.some((dir) => path.startsWith(`${dir}/`));
  return Object.fromEntries(
    Object.entries(files).filter(([path]) => !under(path)),
  );
}
