/**
 * How the selected harnesses become the scan `lint` and `audit` share: what each
 * is scanned with, and where the roots declared for it apply. Pure: the reader
 * of a fork's file and of the disk are handed in.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type { FileView } from "./core/file-view.js";
import { mapNonEmpty, type NonEmpty } from "./core/harness-evidence.js";
import { unresolvedDeclaredRoots } from "./core/surface-discovery.js";
import type { DeclaredHarness } from "./harness-selection.js";
import type { HarnessToScan } from "./scan-harnesses.js";
import { readableSurfaceDir } from "./surface-discovery-fs.js";

/** A scanned directory, and the one the config declaring the roots sits in. */
export interface ScannedAt {
  readonly target: string;
  readonly config: string;
}

/**
 * `harnesses` as they read `at.target`. A declared root is written against the
 * config's own directory, so a nested bundle or another repository has none.
 */
export const declaredAt = <H extends DeclaredHarness>(
  harnesses: NonEmpty<H>,
  at: ScannedAt,
): NonEmpty<H> =>
  at.target === at.config
    ? harnesses
    : mapNonEmpty(harnesses, (h) => ({ ...h, roots: [] }));

/** `h` as a scan reads it: its layout, its dialect, its roots, its fork reader. */
export const harnessToScan = (
  { adapter, roots }: DeclaredHarness,
  forkReaderOf: (adapter: HarnessAdapter) => HarnessToScan["readFork"],
): Readonly<HarnessToScan> => ({
  layout: adapter.layout,
  dialect: adapter.dialect,
  roots,
  readFork: forkReaderOf(adapter),
});

/**
 * One line per declared root its harness reads nothing under. Such a line in
 * the config changes nothing, so a run refuses it rather than stay silent. What
 * counts as read is the scan's own rule, so a linked folder it follows passes.
 */
export const badRootsOf = (
  harnesses: NonEmpty<DeclaredHarness>,
  view: FileView,
): readonly string[] =>
  unresolvedDeclaredRoots(
    harnesses.map(({ adapter, roots }) => ({
      harness: adapter.name,
      layout: adapter.layout,
      roots,
    })),
    (rel) => readableSurfaceDir(view, rel),
  );
