/**
 * `scanFiles` — the browser's door to the deterministic audit engine.
 *
 * `scanPlugin` (src/scan.ts) reads through a `FileView`. `scanFiles` hands
 * it a map view over an in-memory `Record<repoRelativePath, content>` file map —
 * exactly what an in-browser GitHub fetch yields — so the whole deterministic
 * audit (and the `buildAuditReport` it feeds) runs client-side with NO
 * filesystem, NO `child_process`, NO disk I/O at all. One scan, two views: the
 * golden test (`src/scan.golden.test.ts`) pins both outputs.
 *
 * Path model — a SYNTHETIC ROOT ({@link BROWSER_ROOT}): a browser has no real
 * directory, so every path resolves against a fixed absolute sentinel. The
 * report fields that embed the plugin root (`dir`, a resolved hook
 * `script`/`command`, a hook-block `scriptPath`) come out rooted there instead
 * of at a checkout path.
 */
import { claudeCodeLayout } from "./adapters/claude-code/layout.js";
import { claudeCodeDialect } from "./adapters/claude-code/dialect.js";
import type { HarnessDialect } from "./core/dialect.js";
import { folderInstructionsInMap } from "./core/folder-instructions.js";
import type { PluginLayout } from "./core/layout.js";
import { mapView } from "./core/map-view.js";
import { scanHarnesses } from "./scan-harnesses.js";
import type { ScanReport } from "./scan.js";

/**
 * The synthetic absolute root every path in a browser scan resolves against. A
 * pure, deterministic string (never `process.cwd()`), so `join`/`relative` stay
 * side-effect-free and identical on every machine. Exported so a test can
 * normalize an on-disk report's real absolute root to it before comparing.
 */
export const BROWSER_ROOT = "/__testbud_repo__";

/**
 * Scan a file map as a snapshot: no run record counts, no stamp is judged, and
 * a nameless root `SKILL.md` is named after `repoName`.
 */
export function scanFiles(
  files: Record<string, string>,
  layout: PluginLayout = claudeCodeLayout,
  dialect: HarnessDialect = claudeCodeDialect,
  repoName?: string,
): ScanReport {
  return scanHarnesses(
    mapView(files, BROWSER_ROOT),
    [
      {
        layout,
        dialect,
        roots: [],
        folderFiles: () => folderInstructionsInMap(files, layout),
      },
    ],
    { source: { kind: "snapshot", name: repoName } },
  );
}
