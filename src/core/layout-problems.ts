/**
 * What is wrong with the lists of a `PluginLayout`: the facts its types cannot
 * hold. Used by the conformance kit; pure.
 */
import type { ConfigFile, HookFile } from "./layout-files.js";
import { foldersOf, suffixesOf, type FolderKind } from "./layout-lists.js";
import type { PluginLayout, SurfaceKind } from "./layout.js";
import { sourceProblems } from "./source-problems.js";

/** One list a layout holds, under the name of its field. */
interface NamedList {
  readonly field: string;
  readonly paths: readonly string[];
}

const FOLDER_FIELDS = {
  "surfaces.skill": "skill",
  "surfaces.agent": "agent",
  "surfaces.command": "command",
  rules: "rule",
  "outputStyles.folders": "output-style",
} as const satisfies Readonly<Record<string, FolderKind>>;

const KINDS = [
  "skill",
  "agent",
  "command",
] as const satisfies readonly SurfaceKind[];

const pathsOf = (files: readonly ConfigFile[] = []): readonly string[] =>
  files.map((f) => f.path);

const hookPath = (hook: HookFile): string =>
  hook.kind === "file" ? hook.path : hook.dir;

/** Every list of files or folders the layout has; one it omits is not here. */
function listsOf(layout: PluginLayout): readonly NamedList[] {
  const folders = Object.entries(FOLDER_FIELDS).map(([field, kind]) => ({
    field,
    paths: foldersOf(layout, kind).map((f) => f.dir),
  }));
  return [
    ...folders,
    { field: "settings.repo", paths: pathsOf(layout.settings?.repo) },
    { field: "settings.local", paths: pathsOf(layout.settings?.local) },
    { field: "hookFiles", paths: (layout.hookFiles ?? []).map(hookPath) },
    { field: "mcpFiles", paths: pathsOf(layout.mcpFiles) },
    { field: "manifests", paths: pathsOf(layout.manifests) },
    { field: "marketplaces", paths: layout.marketplaces ?? [] },
    { field: "lspServers.files", paths: layout.lspServers?.files ?? [] },
  ];
}

/** A path from the repository root, spelled the one way every reader compares it. */
const isPlainPath = (path: string): boolean =>
  path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

const listProblems = ({ field, paths }: NamedList): readonly string[] => [
  ...paths
    .filter((path) => !isPlainPath(path))
    .map(
      (path) =>
        `layout.${field} lists "${path}": spell it from the repository root, like ".tool/x", with no "./", "..", leading or trailing "/"; leave out what the harness does not have`,
    ),
  ...paths
    .filter((path, i) => paths.indexOf(path) !== i)
    .map((path) => `layout.${field} lists "${path}" twice`),
];

/**
 * An absent key is the one spelling of "this harness has none". TypeScript
 * holds it; an adapter written in JavaScript is held here.
 */
const emptyLists = (layout: PluginLayout): readonly string[] =>
  Object.entries({
    ...Object.fromEntries(
      KINDS.map((kind) => [`surfaces.${kind}`, layout.surfaces[kind]]),
    ),
    rules: layout.rules,
    hookFiles: layout.hookFiles,
    "settings.repo": layout.settings?.repo,
  })
    .filter(([, list]) => list?.length === 0)
    .map(([field]) => `layout.${field} is an empty list: leave the key out`);

/** A hook entry of kind `file` names a file: every reader opens it as one. */
const hookFileProblems = (layout: PluginLayout): readonly string[] =>
  (layout.hookFiles ?? [])
    .filter((hook) => hook.kind === "file" && !/\.[^./]+$/.test(hook.path))
    .map(
      (hook) =>
        `layout.hookFiles has "${hookPath(hook)}" as a file, and it has no extension: a folder of hook files is { kind: "folder", dir, suffix }`,
    );

const suffixProblems = (layout: PluginLayout): readonly string[] =>
  Object.entries(FOLDER_FIELDS)
    .filter(([, kind]) =>
      foldersOf(layout, kind).some((f) => suffixesOf(f).includes("")),
    )
    .map(([field]) => `layout.${field} has "" among its suffixes`);

/** A manifest key loads files into that surface's folder, so there must be one. */
const manifestKeyProblems = (layout: PluginLayout): readonly string[] =>
  KINDS.filter((kind) => {
    const key = layout.manifestSurfaces?.[kind];
    return (
      key !== undefined &&
      (key.key === "" || foldersOf(layout, kind).length === 0)
    );
  }).map(
    (kind) =>
      `layout.manifestSurfaces.${kind} needs a non-empty key and a layout.surfaces.${kind} to load into`,
  );

const noSurface = (layout: PluginLayout): readonly string[] =>
  KINDS.some((kind) => foldersOf(layout, kind).length > 0) ||
  layout.experimental_load !== undefined ||
  Object.values(layout.experimental_sources ?? {}).some(
    (source) => source.discover !== undefined,
  )
    ? []
    : ["layout.surfaces names no surface — at least one kind is required"];

const PROBE = { testbudConformance: { n: 1 } };

function codecProblem({ path, codec }: ConfigFile): readonly string[] {
  try {
    const back = JSON.stringify(codec.parse(codec.render(PROBE)));
    return back === JSON.stringify(PROBE)
      ? []
      : [
          `the codec of "${path}" ("${codec.label}") does not round-trip: rendered then parsed gave ${back}`,
        ];
  } catch (e) {
    return [
      `the codec of "${path}" ("${codec.label}") threw on its own output: ${String(e)}`,
    ];
  }
}

/** Each config file must be read back from what its own codec wrote. */
const codecProblems = (layout: PluginLayout): readonly string[] =>
  [
    ...(layout.settings?.repo ?? []),
    ...(layout.settings?.local ?? []),
    ...layout.manifests,
    ...layout.mcpFiles,
  ].flatMap((file) => [
    ...(file.codec.label === ""
      ? [`the codec of "${file.path}" has no label`]
      : []),
    ...codecProblem(file),
  ]);

/** Every problem with the lists of a layout, in words for its author. */
export const layoutListProblems = (layout: PluginLayout): readonly string[] => [
  ...noSurface(layout),
  ...sourceProblems(layout),
  ...emptyLists(layout),
  ...listsOf(layout).flatMap(listProblems),
  ...hookFileProblems(layout),
  ...suffixProblems(layout),
  ...manifestKeyProblems(layout),
  ...codecProblems(layout),
];
