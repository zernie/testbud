/**
 * Scan a repository under every harness that reads it, as one report.
 *
 * `lint`, `audit` and the leaderboard all scan through here: one harness is a
 * list of one, so there is no second path a repository two harnesses read
 * could miss.
 */
import { map } from "remeda";

import type { FileView } from "./core/file-view.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import { realFilesOf } from "./same-file.js";
import { mergeScans } from "./scan-merge.js";
import { scanPlugin, type ScanHarness, type ScanReport } from "./scan.js";

type ScanOptions = NonNullable<Parameters<typeof scanPlugin>[3]>;

/** What a scan is told that depends on the harness reading. */
type HarnessOption = "readFork" | "onDemand" | "folderFiles";

/** One harness to read the repository under, with its own readers. */
export type HarnessToScan = ScanHarness & Pick<ScanOptions, HarnessOption>;

/** What every harness's scan is told alike. */
export type SharedScanOptions = Omit<
  ScanOptions,
  HarnessOption | "roots" | "run"
>;

/** `view` read under each of `harnesses`, merged into one report. */
export function scanHarnesses(
  view: FileView,
  harnesses: NonEmpty<HarnessToScan>,
  opts: SharedScanOptions = {},
): ScanReport {
  const run = map(harnesses, ({ layout, roots }) => ({
    harness: layout.name,
    layout,
    roots,
  }));
  return mergeScans(
    realFilesOf(
      view,
      map(harnesses, (h) => h.layout),
    ),
    map(harnesses, ({ layout, dialect, ...own }) => ({
      harness: layout.name,
      item: scanPlugin(view, layout, dialect, { ...opts, ...own, run }),
    })),
  );
}
