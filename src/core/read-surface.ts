/**
 * What DISCOVER and PARSE hand to every check: the entries
 * one harness loads with their records, and the ones it leaves with the reason.
 */
import type {
  FoundSurface,
  SurfaceEntry,
  SurfaceRecords,
} from "./surface-source.js";

type Kind = keyof SurfaceRecords;

/**
 * One loaded entry with its record: what every check reads instead of a file.
 * `surface` is what keeps kinds apart: the records' own fields are all
 * optional, so an agent's record would pass for a skill's without it.
 */
export interface ReadSurface<K extends Kind = Kind> {
  readonly surface: K;
  /** How the file map keys it; the path itself when the file map has no such file. */
  readonly key: string;
  /** Its file on disk, absolute. */
  readonly onDisk?: string;
  readonly entry: SurfaceEntry;
  /** What the harness calls it by where it is: its folder or file name, or the name its source gives. */
  readonly loadedAs: string;
  /** The text that is this entry's alone: its file, or its body in a shared one. */
  readonly text: string;
  readonly record: SurfaceRecords[K];
}

/** A file the folders list, before it is parsed. */
export type ListedFile = Omit<ReadSurface, "record" | "surface">;

/** An entry the harness found and left, with the reason. */
export type NotLoadedSurface = Omit<
  Extract<FoundSurface, { kind: "not-loaded" }>,
  "kind"
> & { readonly surface: Kind | "hook" };

/** Every surface of one harness, and the entries it does not load. */
export type ReadSurfaces = {
  readonly [K in Kind]: readonly ReadSurface<K>[];
} & {
  readonly notLoaded: readonly NotLoadedSurface[];
  /** Each time an adapter's own code failed, in words for the report. */
  readonly failures: readonly string[];
};

/** What to call an entry in a message: its file, and which one of the file. */
export const labelOf = ({
  key,
  entry,
}: Pick<ReadSurface, "key" | "entry">): string =>
  entry.id === undefined ? key : `${key}#${entry.id}`;
