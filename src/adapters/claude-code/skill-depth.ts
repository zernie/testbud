/**
 * The skills Claude Code leaves because they sit too deep.
 *
 * It loads `.claude/skills/<name>/SKILL.md` and nothing below that: a skill in
 * `.claude/skills/<group>/<name>/` is never offered (2.1.187 and 2.1.358). One
 * exception goes deeper: a folder with a plugin manifest is a whole plugin, and
 * brings its own `skills/`. Held by `../../loading-oracle.binary.test.ts`.
 *
 * 🔴 NO `remeda` HERE: a compiled hook loads the layout this is part of.
 */
import type {
  DiscoverInput,
  FoundSurface,
  SurfaceSources,
} from "../../entries/harness/kit.js";

const SKILL_FILE = "SKILL.md";

/** A `SKILL.md` below a project's skills folder, more than one folder deep. */
interface DeepSkill {
  readonly path: string;
  readonly home: string;
  /** The folders between the skills folder and the file, two or more. */
  readonly folders: readonly string[];
}

const isSkillFile = (path: string): boolean => path.endsWith(`/${SKILL_FILE}`);

const deepIn = (home: string, path: string): readonly DeepSkill[] => {
  if (!path.startsWith(`${home}/`) || !isSkillFile(path)) return [];
  const folders = path
    .slice(home.length + 1)
    .split("/")
    .slice(0, -1);
  return folders.length > 1 ? [{ path, home, folders }] : [];
};

/** Whether the skill is part of a plugin put whole into the skills folder. */
const isInPlugin = (
  { home, folders }: DeepSkill,
  { layout, repo }: DiscoverInput,
): boolean =>
  layout.manifests.some(
    (m) => repo.read(`${home}/${folders[0] ?? ""}/${m.path}`) !== null,
  );

/** Whether a folder above it is a skill, so the file is that skill's own material. */
const isInSkill = (
  { home, folders }: DeepSkill,
  { repo }: DiscoverInput,
): boolean =>
  folders
    .slice(0, -1)
    .some(
      (_, i) =>
        repo.read([home, ...folders.slice(0, i + 1), SKILL_FILE].join("/")) !==
        null,
    );

const tooDeep = ({ path, home, folders }: DeepSkill): FoundSurface => {
  const extra = folders.length - 1;
  return {
    kind: "not-loaded",
    entry: { path },
    why: `it is ${String(extra)} ${extra === 1 ? "folder" : "folders"} too deep, Claude Code loads only ${home}/<name>/${SKILL_FILE}`,
  };
};

/** What the folders list, with the skills Claude Code never reaches marked so. */
function discover(input: DiscoverInput): readonly FoundSurface[] {
  const homes = (input.layout.surfaces.skill ?? [])
    .filter((f) => f.scope === "project")
    .map((f) => f.dir);
  const left = (path: string): readonly DeepSkill[] =>
    homes
      .flatMap((home) => deepIn(home, path))
      .filter((skill) => !isInPlugin(skill, input));
  const listed = new Set(input.listed.map((f) => f.entry.path));
  const unlisted = homes
    .flatMap((home) => input.repo.files(home))
    .filter((path) => !listed.has(path))
    .flatMap(left)
    .filter((skill) => !isInSkill(skill, input));
  return [
    ...input.listed.flatMap((found) => {
      const deep = left(found.entry.path);
      return deep.length === 0 ? [found] : deep.map(tooDeep);
    }),
    ...unlisted.map(tooDeep),
  ];
}

/** How deep Claude Code looks for skills, for `experimental_sources`. */
export const claudeCodeSkillDepth: NonNullable<SurfaceSources["skill"]> = {
  discover,
};
