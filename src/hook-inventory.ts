/**
 * The disk engine's hook inventory: the {@link HookInventory} of a repository
 * on disk, built from the hook blocks every declared harness reads.
 *
 * Two callers need it, and both used to answer "which hooks exist" their own
 * way: `scanPlugin` (the `Hooks` block, the inventory count, `hook-script-exists`)
 * and `findUntestedSurfaces` (`untested-hook`). Coverage kept a second reader
 * that searched the raw manifest JSON for script-shaped strings, over its own
 * list of files — so it never saw a plugin's hook-convention file (#283) and
 * guessed a script out of hand-written lines. Both now read this one inventory,
 * through whatever view they were handed: the disk, or the browser's file map.
 */
import { join, resolve } from "node:path";
import type { DeclaredHook } from "./core/harness-driver.js";
import type { PluginLayout } from "./core/layout.js";
import { hookLinePlan, type HookLineFacts } from "./core/hook-command.js";
import { ownedInitCommands } from "./core/init-hooks.js";
import { hookSources } from "./hook-sidecar.js";
import { HOOKS_DIR } from "./core/hook-paths.js";
import { hookDiskOf, type FileView } from "./core/file-view.js";
import { hookBlocksOf, type HookReader } from "./hook-blocks.js";
import {
  hookInventory,
  isDependencyPath,
  type HookInventory,
  type HookScriptScan,
} from "./scan-core.js";

/**
 * The three reads the disk hook scan makes, injected: this module does no I/O
 * of its own, so the callers that already hold `node:fs` hand it in.
 */
export interface HookDisk {
  readonly exists: (absPath: string) => boolean;
  /** A file's text; only asked for a path `exists` said is there. */
  readonly read: (absPath: string) => string;
  /** A directory's entry names; only asked for a path `exists` said is there. */
  readonly list: (absPath: string) => readonly string[];
}

/**
 * Whether the files under `node_modules` are there to be seen. A working tree
 * holds its dependencies; a snapshot (a fetched file map) never does, so a
 * missing file there proves nothing.
 */
export type DependencyFiles = "present" | "never-fetched";

function observableIn(
  dependencies: DependencyFiles,
): HookScriptScan["observable"] {
  switch (dependencies) {
    case "present":
      return () => true;
    case "never-fetched":
      return (abs) => !isDependencyPath(abs);
  }
}

/** What the hook scan reads, and whether a dependency's absence says anything. */
export interface HookReading {
  readonly disk: HookDisk;
  readonly dependencies: DependencyFiles;
}

/** The row lines `init` writes or wrote under this layout's harness. */
function initRowLines(layout: HookScriptScan["layout"]): ReadonlySet<string> {
  return layout.initRows === undefined
    ? new Set()
    : ownedInitCommands(layout.name, layout.initRows);
}

/** What decides the exact line `compile` wires under this layout. */
const lineFactsOf = (layout: HookScriptScan["layout"]): HookLineFacts => ({
  projectRootTokens: layout.projectRootTokens,
  shellTool: layout.experimental_hookShellTool,
  failureWiring: layout.hookFailureWiring,
  initRows: initRowLines(layout),
});

/** The hook scan as the view answers it. */
export function diskHookScan(
  dir: string,
  layout: HookScriptScan["layout"],
  { disk, dependencies }: HookReading,
): HookScriptScan {
  const read = (ref: string): string | undefined => {
    const abs = join(dir, ref);
    return disk.exists(abs) ? disk.read(abs) : undefined;
  };
  const hooksDir = join(dir, HOOKS_DIR);
  return {
    root: resolve(dir),
    layout,
    exists: disk.exists,
    observable: observableIn(dependencies),
    plan: hookLinePlan(
      hookSources(disk.exists(hooksDir) ? disk.list(hooksDir) : [], read),
      read,
      lineFactsOf(layout),
    ),
  };
}

/**
 * The inventory of the repository `view` is of, for EVERY declared harness layout:
 * each harness's blocks read under its own layout, each line read by identity
 * with what `compile` writes for THAT harness. Not built from `loadPlugin`,
 * which keeps the one block a run executes.
 */
export function diskHookInventory(
  view: FileView,
  harnesses: readonly HookReader[],
  dependencies: DependencyFiles,
): HookInventory {
  const reading = { disk: hookDiskOf(view), dependencies };
  return hookInventory(
    harnesses.map((harness) => ({
      blocks: hookBlocksOf(view, harness).loaded,
      scan: diskHookScan(view.root, harness.layout, reading),
    })),
  );
}

/** A project's hooks: how they were read, the inventory, and what it declares. */
export interface ProjectHooks {
  readonly reading: HookReading;
  readonly inventory: HookInventory;
  /** Each hook line the project registers, as a world built there declares it. */
  readonly declared: readonly DeclaredHook[];
}

/**
 * The hooks the project `view` is of registers under `layout`: what a harness-test world declares (`./harness-world-run.ts`) and
 * what a six-concept eval run is checked against (`classifyRun`).
 */
export function projectHooks(
  view: FileView,
  layout: PluginLayout,
): ProjectHooks {
  const dependencies = "present";
  const reading = { disk: hookDiskOf(view), dependencies } as const;
  const inventory = diskHookInventory(view, [{ layout }], dependencies);
  const declared = inventory.map((e) => ({
    event: e.event,
    source: e.command,
  }));
  return { reading, inventory, declared };
}
