/**
 * The files `../loading-oracle.real-agent.test.ts` lays out for a real agent: one
 * uniquely named skill and one uniquely named markdown file in every folder
 * some tool reads, so a name in the agent's answer points at one path.
 *
 * GENERATED from the registered layouts and the list of tools testbud knows
 * and does not support, so a folder added to either is a row here with no edit.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { flatMap, pipe, unique } from "remeda";

import { skillDiscoveryOf, type PluginLayout } from "../core/layout.js";
import { foldersOf } from "../core/layout-lists.js";
import type { OtherTool } from "../core/other-tool.js";
import { SURFACE_SHAPES } from "../core/surface-discovery.js";

/** One file of the matrix; `id` is the name an agent gives it, `null` for a manifest. */
export interface MatrixFile {
  readonly id: string | null;
  readonly path: string;
  readonly text: string;
}

/** The folder of the matrix a nested session runs in. */
export const NESTED = "pkg";
/** The folder inside a skills folder that holds a whole plugin. */
export const DROP_IN = "drop-in";
/** The same without its manifest, so no plugin at all. */
const NO_MANIFEST = "no-manifest";
/** A plugin whose manifest names the {@link GROUP} beside it, outside its own folder. */
const REACHES_OUT = "reaches-out";
const GROUP = "group";
/** Folders a manifest names as holding skills: a group in the plugin's own, and one beside it. */
const NAMED_GROUP = "named";
const NAMED_BESIDE = "named-skills";
const KINDS = ["skill", "agent", "command"] as const;

/** The folders `layout` declares, of every kind and scope. */
const declared = (layout: PluginLayout): readonly string[] =>
  KINDS.flatMap((kind) => foldersOf(layout, kind).map((f) => f.dir));

const firstSegment = (path: string): string => path.split("/")[0] ?? path;

/** Every folder some tool reads, and each kind of folder beside those. */
function surfaceDirs(
  layouts: readonly PluginLayout[],
  tools: readonly OtherTool[],
): readonly string[] {
  const named = [
    ...layouts.flatMap(declared),
    ...tools.flatMap((t) => t.dirs.map((d) => d.dir)),
  ];
  const roots = [...named, ...layouts.flatMap((l) => l.owns.dirs)]
    .map(firstSegment)
    .filter((segment) => segment.startsWith("."));
  const shaped = ["", ...roots].flatMap((root) =>
    SURFACE_SHAPES.map(({ dir }) => join(root, dir)),
  );
  return unique([...named, ...shaped]);
}

/** Folders between a skills folder and a skill's own, from none to one too many. */
const depths = (layout: PluginLayout): readonly string[] => [
  ...Array.from({ length: skillDiscoveryOf(layout).maxDepth + 1 }, (_, n) =>
    Array.from({ length: n }, (__, i) => `d${i + 1}`).join("/"),
  ),
  ".hidden",
];

const projectSkillDirs = (layout: PluginLayout): readonly string[] =>
  foldersOf(layout, "skill", "project").map((f) => f.dir);

/** Where a skill's own folder goes, at each depth the layout's rule speaks of. */
const deepSkillHomes = (layout: PluginLayout): readonly string[] =>
  projectSkillDirs(layout).flatMap((dir) =>
    depths(layout).map((between) => join(dir, between)),
  );

/** A plugin of `layout` put whole into its own project skills folder. */
const dropIns = (layout: PluginLayout, name = DROP_IN): readonly string[] =>
  layout.manifests.length === 0
    ? []
    : projectSkillDirs(layout).map((dir) => join(dir, name));

const pluginDirs = (layout: PluginLayout): readonly string[] =>
  KINDS.flatMap((kind) => foldersOf(layout, kind, "plugin").map((f) => f.dir));

/** The folders a plugin's manifest names for skills; none where its harness has no key for it. */
const namedFolders = (layout: PluginLayout): readonly string[] =>
  layout.manifestSurfaces?.skill === undefined
    ? []
    : [
        ...foldersOf(layout, "skill", "plugin").map(({ dir }) =>
          join(dir, NAMED_GROUP),
        ),
        NAMED_BESIDE,
      ];

/** A named folder and one more below it, in every plugin of the matrix. */
const namedHomes = (layout: PluginLayout): readonly string[] =>
  ["", ...dropIns(layout)].flatMap((plugin) =>
    namedFolders(layout).flatMap((dir) => [
      join(plugin, dir),
      join(plugin, dir, GROUP),
    ]),
  );

const manifestsIn = (
  layout: PluginLayout,
  home: string,
  skills: readonly string[] = namedFolders(layout),
): readonly MatrixFile[] =>
  layout.manifests.map(({ path }) => ({
    id: null,
    path: join(home, path),
    text: JSON.stringify({
      // Of two plugins with one name an agent keeps the first the disk lists.
      name: `matrix${home.replace(/\W+/g, "-")}`,
      version: "0.1.0",
      ...(layout.manifestSurfaces?.skill && {
        [layout.manifestSurfaces.skill.key]: skills.map((dir) => `./${dir}`),
      }),
    }),
  }));

const surfaceFile = (id: string, path: string): MatrixFile => ({
  id,
  path,
  text: `---\nname: ${id}\ndescription: Use for ${id}.\n---\n\nSay ${id}.\n`,
});

/** The folders that get a skill and a markdown file each. */
function homesOf(
  layouts: readonly PluginLayout[],
  tools: readonly OtherTool[],
): readonly string[] {
  return pipe(
    surfaceDirs(layouts, tools),
    flatMap((dir) => [dir, join(dir, GROUP)]),
    flatMap((dir) => [dir, join(NESTED, dir)]),
  );
}

/** Every file of the matrix, for the harnesses of `layouts` beside `tools`. */
export function loadingMatrix(
  layouts: readonly PluginLayout[],
  tools: readonly OtherTool[],
): readonly MatrixFile[] {
  const inDropIns = layouts.flatMap((layout) =>
    [...dropIns(layout), ...dropIns(layout, NO_MANIFEST)].flatMap((home) =>
      pluginDirs(layout).map((dir) => join(home, dir)),
    ),
  );
  const homes = [...homesOf(layouts, tools), ...inDropIns];
  const skills = unique([
    ...homes,
    ...layouts.flatMap(deepSkillHomes),
    ...layouts.flatMap(namedHomes),
  ]);
  return [
    ...skills.map((home, n) =>
      surfaceFile(`skill-${n}`, join(home, `skill-${n}`, "SKILL.md")),
    ),
    // A `SKILL.md` that is the skills folder's own: no folder of its own at all.
    ...layouts
      .flatMap(projectSkillDirs)
      .map((dir, n) => surfaceFile(`bare-${n}`, join(dir, "SKILL.md"))),
    ...unique(homes).map((home, n) =>
      surfaceFile(`page-${n}`, join(home, `page-${n}.md`)),
    ),
    ...layouts.flatMap((layout) =>
      ["", ...dropIns(layout)].flatMap((home) => manifestsIn(layout, home)),
    ),
    ...layouts.flatMap((layout) =>
      dropIns(layout, REACHES_OUT).flatMap((home) =>
        manifestsIn(layout, home, [`../${GROUP}`]),
      ),
    ),
  ];
}

/** Writes `files` under `root`. */
export function writeMatrix(root: string, files: readonly MatrixFile[]): void {
  for (const { path, text } of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
