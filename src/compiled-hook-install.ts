/**
 * Compiles one hook program and wires it into one harness's settings: the step
 * `testbud compile` runs per hook and harness. The adapter is a parameter, so
 * the same code is held to agents that are in no registry
 * (`compiled-hook-install.test.ts`).
 */
import { resolve } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import type { ReadOutcome } from "./core/file-view.js";
import {
  hookGateRef,
  hookRuntimeRef,
  runProgramCommand,
  type HookRuntime,
} from "./core/hook-command.js";
import {
  compileHookProgram,
  dispatchKind,
  type AnyHook,
  type CompiledHookProgram,
} from "./core/hook-program.js";
import type { HookProtocol } from "./core/hook-protocol.js";
import { settingsTarget } from "./core/layout-lists.js";
import { editSettings } from "./core/settings-edit.js";
import { normalizeHookRef } from "./hook-install.js";
import { hookStampPath, loadHookProgram } from "./hook-runtime.js";
import { hookSidecar } from "./hook-sidecar.js";

/** Where the hook is installed, and what the project around it provides. */
export interface HookInstallSite {
  readonly root: string;
  readonly registeredProviders: readonly string[];
  /** The runtime the wired line starts. */
  readonly runtime: HookRuntime;
  readonly read: (path: string) => ReadOutcome;
  /** Writes a file, making its directory. */
  readonly write: (path: string, text: string) => void;
}

/** The hook as compiled, and the settings file it was wired into. */
export interface InstalledHook {
  readonly program: AnyHook;
  readonly compiled: CompiledHookProgram;
  readonly settingsPath: string;
  readonly hookProtocol: HookProtocol;
}

/** A harness whose hooks are shell commands in a settings file. */
type ShellAdapter = Extract<HarnessAdapter, { readonly shellHooks: true }>;

/**
 * Compile the hook for one harness.
 *
 * 🔴 The line is ANCHORED AT THE PROJECT ROOT. A hook command does not run with a
 * stable cwd. Measured 2026-09-10 in a consumer repo: after a compile, one `cd`
 * into a subdirectory made a PreToolUse gate fail to load, and a gate that cannot
 * load must block, so every command was refused, the repair included.
 *
 * 🔴 And launched LOCALLY, not through `npx`: 193 ms against 2545 ms on a warm
 * cache, on every tool call. What a failure does is the hook's failure policy,
 * which `compileHookProgram` writes (see `wireHookCommand`).
 */
function compileFor(
  { layout, dialect, hookProtocol }: ShellAdapter,
  { source, program, ref }: HookToWire,
  { registeredProviders, runtime }: HookInstallSite,
): CompiledHookProgram {
  const shellTool = layout.experimental_hookShellTool;
  return compileHookProgram(source, program, {
    gateCommand: runProgramCommand(
      hookRuntimeRef(layout.projectRootTokens, runtime),
      hookGateRef(ref, layout.projectRootTokens),
      shellTool,
    ),
    hookShellTool: shellTool,
    dialect,
    hookProtocol,
    hookFailureWiring: layout.hookFailureWiring,
    settings: settingsTarget(layout)?.codec,
    registeredProviders,
  });
}

/** A hook file as read: its text, its program, and its canonical path. */
interface HookToWire {
  readonly source: string;
  readonly program: AnyHook;
  /**
   * Two spellings of the same file must produce the same command, or
   * recompiling appends a duplicate block instead of replacing the first.
   */
  readonly ref: string;
}

async function readHook(
  file: string,
  { root, read }: HookInstallSite,
): Promise<HookToWire> {
  const outcome = read(resolve(root, file));
  if (outcome.kind !== "text")
    throw new Error(`${file} cannot be read (${outcome.kind}).`);
  const program = await loadHookProgram(file, root);
  return { source: outcome.text, program, ref: normalizeHookRef(file) };
}

/**
 * The tamper-evident stamp beside the source. The role is recorded with it:
 * `lint` rebuilds the exact line compile writes from it (`hookLinePlan`), so a
 * wired line is read by identity, not parsed.
 */
const stampOf = (
  file: string,
  { program }: HookToWire,
  { stamp }: CompiledHookProgram,
): string => hookSidecar.encode({ file, stamp, role: dispatchKind(program) });

/** Compile `file`, write its stamp, and merge its entry into the harness's settings. */
export async function installCompiledHook(
  file: string,
  adapter: HarnessAdapter,
  site: HookInstallSite,
): Promise<InstalledHook> {
  // `shellHooks` narrows the adapter union: a harness whose hooks are code
  // modules has no settings block to install into, and the type says so.
  const target = settingsTarget(adapter.layout);
  if (!adapter.shellHooks || target === undefined)
    throw new Error(
      `Harness "${adapter.name}" has no shell-hook settings to install into.`,
    );
  const hook = await readHook(file, site);
  const compiled = compileFor(adapter, hook, site);
  // Over the settings as they are, so the user's comments survive (#1039).
  const settings = resolve(site.root, target.path);
  const { text } = editSettings(target, site.read(settings), (existing) =>
    adapter.hookProtocol.mergeRegistrations(existing, compiled.hooks, hook.ref),
  );
  site.write(hookStampPath(file, site.root), stampOf(file, hook, compiled));
  site.write(settings, text);
  return {
    program: hook.program,
    compiled,
    settingsPath: target.path,
    hookProtocol: adapter.hookProtocol,
  };
}
