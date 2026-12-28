/**
 * What Claude Code reads from the folders a plugin has at its root: `skills/`,
 * `agents/`, `commands/` and `hooks/`.
 *
 * It reads them only of a plugin (2.1.358, held by
 * `../../loading-oracle.binary.test.ts`). In any other repository an `agents/`
 * is a folder like `docs/`, so what is in it is reported and never graded. The
 * root is a plugin when it has a manifest, its own or the vendor-neutral one,
 * or when a marketplace lists the root itself. A marketplace file alone says
 * nothing: its plugins are mostly in other folders. A root the repository's
 * owner names is read whether or not the repository is a plugin.
 *
 * 🔴 NO `remeda` HERE: a compiled hook loads the layout this is part of.
 */
import { posix } from "node:path";

import type {
  Load,
  LoadAnswer,
  LoadInput,
  RepositoryInput,
  SessionLoad,
} from "../../entries/harness/kit.js";
import { claudeCodeSkillDepth, type Split } from "./skill-depth.js";
import {
  hasManifest,
  listedByManifest,
  listedByMarketplaces,
} from "./skill-paths.js";

/** The kinds that are an entry each, with where the layout and a session hold them. */
const SURFACES = [
  { kind: "skill", field: "skills" },
  { kind: "agent", field: "agents" },
  { kind: "command", field: "commands" },
] as const;
type Surface = (typeof SURFACES)[number];

/** The folders of one kind, a plugin's or the project's own. */
const dirsOf = (
  { layout }: LoadInput,
  { kind }: Surface,
  scope: "project" | "plugin",
): readonly string[] =>
  (layout.surfaces[kind] ?? [])
    .filter((f) => f.scope === scope)
    .map(({ dir }) => dir);

const isUnder =
  (path: string) =>
  (dir: string): boolean =>
    path.startsWith(`${dir}/`);

/** Whether the repository itself is a plugin, by its own word or a marketplace's. */
const isPlugin = (
  input: RepositoryInput,
  plugins: readonly string[],
): boolean =>
  hasManifest(input, "") ||
  plugins.includes(".") ||
  input.pluginBy !== undefined;

/** A file, and the plugin folder it is in. */
interface Placed {
  readonly path: string;
  readonly dir: string;
}

/** Whether it is in a plugin of its own below `dir`: listed, or with a manifest. */
const isInPluginOf = (
  input: LoadInput,
  plugins: readonly string[],
  { path, dir }: Placed,
): boolean =>
  plugins.some(isUnder(path)) ||
  posix
    .relative(dir, posix.dirname(path))
    .split("/")
    .map((_, n, folders) => posix.join(dir, ...folders.slice(0, n + 1)))
    .some((folder) => hasManifest(input, folder));

/**
 * Whether it is a file of the project's own folder under its other name: a link
 * the lister followed and counted once. A copy is listed at both paths, so the
 * project's own path is among the listed ones and this one is just a copy.
 */
const isProjectFile = (
  input: LoadInput,
  surface: Surface,
  { path, dir }: Placed,
): boolean =>
  dirsOf(input, surface, "project")
    .map((own) => posix.join(own, posix.relative(dir, path)))
    .some(
      (own) =>
        !input.listed.project[surface.field].some((e) => e.path === own) &&
        input.repo.read(own) !== null,
    );

const whyLeft = (what: string, { layout }: RepositoryInput): string =>
  `Claude Code reads ${what} only in a plugin, and this repository is none: add ${layout.manifests.map((m) => m.path).join(" or ")}, or set "roots": ["."] for ${layout.name} in .testbudrc.json to have it read anyway`;

/** The plugin folder `path` is in, when that folder alone makes it load. */
function pluginFolderOf(
  path: string,
  surface: Surface,
  input: LoadInput,
): string | undefined {
  const { plugins } = listedByMarketplaces(input);
  return dirsOf(input, surface, "plugin")
    .filter(isUnder(path))
    .slice(0, 1)
    .find(
      (dir) =>
        !isInPluginOf(input, plugins, { path, dir }) &&
        !isProjectFile(input, surface, { path, dir }),
    );
}

/**
 * `split` in a repository that is no plugin: what only a plugin's folder has
 * loads for nobody.
 */
function inNoPlugin(split: Split, surface: Surface, input: LoadInput): Split {
  const isProjects = new Set(split.project.map((e) => e.path));
  const judged = split.plugin.map((entry) => ({
    entry,
    dir: isProjects.has(entry.path)
      ? undefined
      : pluginFolderOf(entry.path, surface, input),
  }));
  const left = judged.flatMap(({ entry, dir }) =>
    dir === undefined
      ? []
      : [
          {
            surface: surface.kind,
            entry,
            why: whyLeft(`${dir}/`, input),
          },
        ],
  );
  return {
    project: split.project,
    plugin: judged.filter((j) => j.dir === undefined).map((j) => j.entry),
    notLoaded: [...split.notLoaded, ...left],
  };
}

/** `split` in a plugin: what its manifest lists out of the project's folder is the plugin's too. */
function inPlugin(split: Split, { kind }: Surface, input: LoadInput): Split {
  const listed = listedByManifest(input, "", kind);
  const shared = split.project.filter(({ path }) =>
    listed.some((dir) => dir === path || isUnder(path)(dir)),
  );
  return { ...split, plugin: [...split.plugin, ...shared] };
}

/** One kind, as Claude Code loads it. */
function splitOf(surface: Surface, input: LoadInput): Split {
  const { project, plugin, notLoaded } = input.listed;
  const listed: Split = {
    project: project[surface.field],
    plugin: plugin?.[surface.field] ?? [],
    notLoaded: notLoaded.filter((n) => n.surface === surface.kind),
  };
  const reached =
    surface.kind === "skill" ? claudeCodeSkillDepth(listed, input) : listed;
  return isPlugin(input, listedByMarketplaces(input).plugins)
    ? inPlugin(reached, surface, input)
    : inNoPlugin(reached, surface, input);
}

const NONE: SessionLoad = { hooks: [], skills: [], agents: [], commands: [] };

/** The skills, agents and commands asked about, in both sessions. */
function surfacesIn(input: LoadInput): LoadAnswer {
  const splits = SURFACES.filter(({ kind }) => input.kinds.includes(kind)).map(
    (surface) => ({ field: surface.field, split: splitOf(surface, input) }),
  );
  const session = (of: "project" | "plugin"): SessionLoad => ({
    ...NONE,
    ...Object.fromEntries(splits.map(({ field, split }) => [field, split[of]])),
  });
  return {
    project: session("project"),
    plugin: session("plugin"),
    notLoaded: splits.flatMap(({ split }) => split.notLoaded),
  };
}

/**
 * The hooks. A plugin's are the manifest's own, every file it names and
 * `hooks/hooks.json`, all together; a session in the repository runs the
 * settings' alone (2.1.358, held by `./hook-loading.binary.test.ts`).
 */
function hooksIn(input: LoadInput): LoadAnswer {
  const { plugin, project, notLoaded } = input.listed;
  const isRead =
    isPlugin(input, listedByMarketplaces(input).plugins) ||
    input.roots.includes(".");
  if (isRead || plugin === undefined) return input.listed;
  const left = plugin.hooks.map(({ file }) => ({
    surface: "hook" as const,
    entry: { path: file },
    why: whyLeft(file, input),
  }));
  return { project, notLoaded: [...notLoaded, ...left] };
}

/** What Claude Code loads in a repository, for `experimental_load`. */
export const claudeCodeLoad: Load = (input) => {
  const surfaces = surfacesIn(input);
  const hooks: LoadAnswer = input.kinds.includes("hook")
    ? hooksIn(input)
    : { project: NONE, notLoaded: [] };
  const plugin = {
    ...(surfaces.plugin ?? NONE),
    hooks: hooks.plugin?.hooks ?? [],
  };
  return {
    project: { ...surfaces.project, hooks: hooks.project.hooks },
    ...(Object.values(plugin).some((held) => held.length > 0)
      ? { plugin }
      : {}),
    notLoaded: [...hooks.notLoaded, ...surfaces.notLoaded],
  };
};
