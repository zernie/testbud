/**
 * The folders a plugin manifest and a marketplace file name for skills, by
 * repo-relative path. A file that is missing, broken or of another shape names
 * none: what is wrong with it is another check's to say.
 *
 * 🔴 NO `remeda` AND NO SCHEMA LIBRARY HERE: a compiled hook loads the layout
 * this is part of.
 */
import { posix } from "node:path";

import type { DiscoverInput } from "../../entries/harness/kit.js";

type Json = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** What `parse` makes of the file at `path`; an empty record when it makes nothing. */
function recordAt(
  { repo }: DiscoverInput,
  path: string,
  parse: (text: string) => unknown,
): Json {
  const text = repo.read(path);
  if (text === null) return {};
  try {
    const value = parse(text);
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

/** Whether Claude Code takes a listed path: it starts with `./` and stays inside its root. */
const isTaken = (listed: string): boolean =>
  (listed === "." || listed.startsWith("./")) &&
  posix.normalize(listed).split("/")[0] !== "..";

/** The path or paths `value` lists, below `root`, without those Claude Code refuses. */
function pathsIn(value: unknown, root: string): readonly string[] {
  const items: readonly unknown[] = Array.isArray(value) ? value : [value];
  return items
    .filter((v): v is string => typeof v === "string")
    .filter(isTaken)
    .map((v) => folder(posix.join(root, v)));
}

/** `path` without the slash it may end with. */
const folder = (path: string): string =>
  path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;

const skillsKey = ({ layout }: DiscoverInput): string =>
  layout.manifestSurfaces?.skill?.key ?? "skills";

/** The folders the manifest of the plugin at `root` names. */
export const listedByManifest = (
  input: DiscoverInput,
  root: string,
): readonly string[] =>
  input.layout.manifests.flatMap(({ path, codec }) => {
    const at = posix.join(root, path);
    const manifest = recordAt(input, at, (text) => codec.parse(text));
    return pathsIn(manifest[skillsKey(input)], root);
  });

/** What the marketplace files name. */
interface MarketplaceFolders {
  /** Each plugin that is a folder here; `.` is the repository itself. */
  readonly plugins: readonly string[];
  readonly skills: readonly string[];
}

/** The folders the repository's marketplace files name, plugins and their skills. */
export function listedByMarketplaces(input: DiscoverInput): MarketplaceFolders {
  const entries = (input.layout.marketplaces ?? []).flatMap((path) => {
    const file = recordAt(input, path, (text): unknown => JSON.parse(text));
    const listed: readonly unknown[] = Array.isArray(file["plugins"])
      ? file["plugins"]
      : [];
    return listed.filter(isRecord);
  });
  const named = entries.flatMap((entry) =>
    pathsIn(entry["source"], "").map((plugin) => ({
      plugin,
      skills: pathsIn(entry[skillsKey(input)], plugin),
    })),
  );
  return {
    plugins: named.map((n) => n.plugin),
    skills: named.flatMap((n) => n.skills),
  };
}
