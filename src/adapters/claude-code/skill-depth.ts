/**
 * The skills Claude Code leaves because of where their `SKILL.md` sits.
 *
 * In a project it loads `.claude/skills/<name>/SKILL.md`; in a plugin,
 * `skills/<name>/SKILL.md`. Nothing deeper loads, and a `SKILL.md` directly in
 * `.claude/skills/` does not load either. Seen on 2.1.187 and 2.1.358, and held
 * by `../../loading-oracle.binary.test.ts`.
 *
 * REPORTED ONLY WHEN NO START LOADS IT, so these are left alone:
 * - what a manifest or a marketplace entry names. `"skills": ["./skills/group"]`
 *   loads `skills/group/<name>/`, and `["./skills/group/deep"]` that one skill;
 * - what is in a plugin of its own: a folder with a manifest put whole into
 *   `.claude/skills/` is read as a plugin, with its own `skills/`;
 * - what is inside a skill, which is that skill's own material;
 * - what this pass cannot read, such as a skills folder linked from outside the
 *   repository. A manifest there reads the same as no manifest, so nothing is
 *   said and the file stays as it was listed;
 * - a plugin's `skills/SKILL.md`. It LOADS, as the skill called `skills`, and
 *   hides every other skill of the folder.
 *
 * 🔴 NO `remeda` HERE: a compiled hook loads the layout this is part of.
 */
import { posix } from "node:path";

import type {
  DiscoverInput,
  FoundSurface,
  SurfaceSources,
} from "../../entries/harness/kit.js";
import { listedByMarketplaces, listedByManifest } from "./skill-paths.js";

const SKILL_FILE = "SKILL.md";

/** A folder skills are looked for in. */
interface Home {
  readonly dir: string;
  /** A project's own folder, where a `SKILL.md` directly inside does not load. */
  readonly scope: "project" | "plugin";
}

/** Where a scan looks for skills, and the folders something names on purpose. */
interface Places {
  readonly homes: readonly Home[];
  /** Folders a manifest or a marketplace entry names as skills, or as a folder of them. */
  readonly named: readonly string[];
  /** Those of them a plugin inside `.claude/skills/` names, which no other list has. */
  readonly namedInside: readonly string[];
  /** Folders a marketplace entry names as plugins of their own. */
  readonly plugins: readonly string[];
}

/** A `SKILL.md` in a home, and the folders between the two. */
interface Placed {
  readonly path: string;
  readonly home: Home;
  readonly folders: readonly string[];
}

const homesIn = (
  { layout }: DiscoverInput,
  scope: Home["scope"],
): readonly Home[] =>
  (layout.surfaces.skill ?? [])
    .filter((f) => f.scope === scope)
    .map(({ dir }) => ({ dir, scope }));

const hasManifest = (
  { layout, repo }: DiscoverInput,
  folder: string,
): boolean =>
  layout.manifests.some((m) => repo.read(posix.join(folder, m.path)) !== null);

/** The plugins put whole into a project's skills folder. */
const dropIns = (
  input: DiscoverInput,
  project: readonly Home[],
): readonly string[] => {
  const folders = project.flatMap(({ dir }) =>
    input.repo.files(dir).map(
      (path) =>
        `${dir}/${path
          .slice(dir.length + 1)
          .split("/", 1)
          .join("")}`,
    ),
  );
  return [...new Set(folders)].filter((folder) => hasManifest(input, folder));
};

/** The folders the plugin at `root` keeps skills in. */
const homesOfPlugin =
  (input: DiscoverInput) =>
  (root: string): readonly Home[] =>
    homesIn(input, "plugin").map((home) => ({
      ...home,
      dir: posix.join(root, home.dir),
    }));

function placesOf(input: DiscoverInput): Places {
  const project = homesIn(input, "project");
  const market = listedByMarketplaces(input);
  const inside = dropIns(input, project);
  const isPlugin = hasManifest(input, "") || market.plugins.includes(".");
  const roots = [...(isPlugin ? [""] : []), ...inside];
  const namedInside = inside.flatMap((root) => listedByManifest(input, root));
  const named = [
    ...listedByManifest(input, ""),
    ...namedInside,
    ...market.skills,
  ].filter(isFolder);
  return {
    // The project's last: a plugin put inside it has folders of its own.
    homes: [
      ...roots.flatMap(homesOfPlugin(input)),
      ...named.map((dir): Home => ({ dir, scope: "plugin" })),
      ...project,
    ],
    named,
    namedInside,
    plugins: market.plugins.filter(isFolder),
  };
}

/** Not the whole repository, which is no folder of skills. */
const isFolder = (dir: string): boolean => dir !== ".";

/** Where `path` is, by the first home that holds it; `[]` for any other file. */
const placed = (path: string, homes: readonly Home[]): readonly Placed[] =>
  path.endsWith(`/${SKILL_FILE}`)
    ? homes
        .filter(({ dir }) => path.startsWith(`${dir}/`))
        .slice(0, 1)
        .map((home) => ({
          path,
          home,
          folders: path
            .slice(home.dir.length + 1)
            .split("/")
            .slice(0, -1),
        }))
    : [];

/** Whether the file is where the home alone makes it load. */
const isInPlace = ({ home, folders }: Placed): boolean =>
  folders.length === 1 || (folders.length === 0 && home.scope === "plugin");

/** Whether `named` holds the skill's folder, or the folder that holds it. */
const isNamed = ({ path }: Placed, named: readonly string[]): boolean =>
  named.some(
    (dir) =>
      dir === posix.dirname(path) || dir === posix.dirname(posix.dirname(path)),
  );

/** The folders above the skill's own, from the home down. */
const above = ({ home, folders }: Placed): readonly string[] =>
  folders
    .map((_, n) => posix.join(home.dir, ...folders.slice(0, n)))
    .filter((dir) => home.scope === "plugin" || dir !== home.dir);

/** Whether it is part of a plugin of its own, below the home. */
function isInPlugin(skill: Placed, at: Places, input: DiscoverInput): boolean {
  const { home, folders, path } = skill;
  // In a project's folder Claude Code looks for a manifest one folder down, and no deeper.
  const within =
    home.scope === "project"
      ? [posix.join(home.dir, folders.at(0) ?? "")]
      : above(skill);
  return (
    within.some((dir) => dir !== home.dir && hasManifest(input, dir)) ||
    at.plugins.some((dir) => path.startsWith(`${dir}/`))
  );
}

const isInSkill = (skill: Placed, { repo }: DiscoverInput): boolean =>
  above(skill).some((dir) => repo.read(`${dir}/${SKILL_FILE}`) !== null);

const isLeft = (skill: Placed, at: Places, input: DiscoverInput): boolean =>
  !isInPlace(skill) &&
  !isNamed(skill, at.named) &&
  !isInPlugin(skill, at, input);

/** Whether the file is in sight. Where it is not, nor is a manifest beside it. */
const isInSight = ({ path }: Placed, { repo }: DiscoverInput): boolean =>
  repo.read(path) !== null;

/** What is wrong with where it sits. */
const placeOf = ({ folders }: Placed): string => {
  const extra = folders.length - 1;
  if (extra < 0) return "directly in the skills folder";
  return `${String(extra)} ${extra === 1 ? "folder" : "folders"} too deep`;
};

/** How a plugin has a deeper one load, for its reason. */
const orNamed = ({ scope }: Home): string =>
  scope === "plugin" ? ` and the folders the manifest's "skills" names` : "";

const notLoaded = (skill: Placed): FoundSurface => ({
  kind: "not-loaded",
  entry: { path: skill.path },
  why: `it is ${placeOf(skill)}, Claude Code loads only ${skill.home.dir}/<name>/${SKILL_FILE}${orNamed(skill.home)}`,
});

/**
 * What is said of a skill: `ifLoads` where a start can load it, else that none
 * does. The ONE answer for every `SKILL.md`, whether a list already has it or
 * not: two answers once disagreed about a skill's own material.
 */
const judgeWith =
  (at: Places, input: DiscoverInput) =>
  (
    skill: Placed,
    ifLoads: readonly FoundSurface[],
  ): readonly FoundSurface[] => {
    if (!isLeft(skill, at, input) || !isInSight(skill, input)) return ifLoads;
    return isInSkill(skill, input) ? [] : [notLoaded(skill)];
  };

/** What the folders list, with the skills Claude Code never reaches marked so. */
function discover(input: DiscoverInput): readonly FoundSurface[] {
  const at = placesOf(input);
  const judge = judgeWith(at, input);
  const listed = new Set(input.listed.map((f) => f.entry.path));
  const files = new Set(at.homes.flatMap(({ dir }) => input.repo.files(dir)));
  return [
    ...input.listed.flatMap((found) => {
      const skill = placed(found.entry.path, at.homes).at(0);
      return skill === undefined ? [found] : judge(skill, [found]);
    }),
    ...[...files]
      .filter((path) => !listed.has(path))
      .flatMap((path) => placed(path, at.homes))
      .flatMap((skill) =>
        judge(
          skill,
          // Only what a manifest inside the skills folder names: no list has it.
          isNamed(skill, at.namedInside)
            ? [{ kind: "loaded", entry: { path: skill.path } }]
            : [],
        ),
      ),
  ];
}

/** Where Claude Code looks for skills, for `experimental_sources`. */
export const claudeCodeSkillDepth: NonNullable<SurfaceSources["skill"]> = {
  discover,
};
