/**
 * Writes the start-of-session check described in `src/hook-check.ts` and adds its
 * entry to each harness's settings. `testbud compile` calls this once, after it
 * has merged the hooks.
 *
 * The list of files comes from the settings as they are now, not from the hooks
 * this run compiled. So compiling one hook does not make the check forget the
 * others, and compiling twice changes nothing. The entry is found again by the
 * script's path, so a recompile replaces it in place and leaves any
 * `SessionStart` hook the user wrote alone.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import { checkPaths, commandsIn, renderHookCheck } from "./hook-check.js";
import { HOOK_CHECK_REF, sessionCheckCommand } from "./core/hook-command.js";
import { readHookRuntime } from "./hook-install.js";
import type { ReadOutcome } from "./core/file-view.js";
import type { ConfigFile } from "./core/layout-files.js";
import { settingsTarget } from "./core/layout-lists.js";
import { editSettings, settingsIn } from "./core/settings-edit.js";

/** A harness whose hooks are shell commands listed in a settings file. */
type ShellAdapter = Extract<HarnessAdapter, { readonly shellHooks: true }>;

function isShellAdapter(adapter: HarnessAdapter): adapter is ShellAdapter {
  return adapter.shellHooks;
}

/** A harness, the settings file its hooks are written to, and what that holds. */
interface Installed {
  readonly adapter: ShellAdapter;
  readonly target: ConfigFile;
  readonly settings: Readonly<Record<string, unknown>>;
}

/** The file's text, or that there is none yet; one that cannot be read throws. */
function read(path: string): ReadOutcome {
  return existsSync(path)
    ? { kind: "text", text: readFileSync(path, "utf-8") }
    : { kind: "missing" };
}

/** One harness's settings as a plain object, or `undefined` if the file does not exist yet. */
function readSettings(
  target: ConfigFile,
  cwd: string,
): Installed["settings"] | undefined {
  return settingsIn(target, read(resolve(cwd, target.path)));
}

/** The event a session opens with, as this harness spells it: `SessionStart`, `sessionStart`. */
const sessionStartOf = ({ dialect }: ShellAdapter): string | undefined =>
  dialect.hookEvents.find((event) => event.toLowerCase() === "sessionstart");

const warn = (message: string): void => {
  console.warn(`⚠ hook-check: ${message}`);
};

/** Add the check's session-start entry to one harness's settings, or replace it where it already is. */
function registerCheck({ adapter, target }: Installed, cwd: string): void {
  const event = sessionStartOf(adapter);
  if (event === undefined) {
    // An event the harness does not know can switch its whole hooks file off.
    warn(
      `${adapter.name} has no session-start event, so nothing tells its user when the hook runtime is missing.`,
    );
    return;
  }
  const command = sessionCheckCommand(adapter.layout.projectRootTokens);
  const path = resolve(cwd, target.path);
  // Over the file as it is, so the user's comments survive (#1039).
  const { text } = editSettings(target, read(path), (existing) =>
    adapter.hookProtocol.mergeRegistrations(
      existing,
      { [event]: [{ hooks: [{ type: "command", command }] }] },
      HOOK_CHECK_REF,
    ),
  );
  writeFileSync(path, text);
}

export function installHookCheck(
  adapters: readonly HarnessAdapter[],
  cwd: string = process.cwd(),
): void {
  const found = adapters.filter(isShellAdapter).flatMap((adapter) => {
    const target = settingsTarget(adapter.layout);
    if (target === undefined) return [];
    const settings = readSettings(target, cwd);
    return settings === undefined ? [] : [{ adapter, target, settings }];
  });
  const { paths, unsafe } = checkPaths(
    found.flatMap((f) => commandsIn(f.settings.hooks)),
  );
  for (const path of unsafe) {
    warn(
      `${path} has characters the check cannot quote safely, so it is NOT covered.`,
    );
  }
  if (paths.length === 0) return;

  const script = resolve(cwd, HOOK_CHECK_REF);
  mkdirSync(dirname(script), { recursive: true });
  // The cure the notice names depends on WHICH runtime this project starts: a
  // consumer installs it, the testbud package itself builds it (`hookRuntimeFor`).
  writeFileSync(script, renderHookCheck(paths, readHookRuntime(cwd).cure));
  for (const installed of found) registerCheck(installed, cwd);
  console.log(
    `✓ ${HOOK_CHECK_REF} → SessionStart notice for ${paths.length} wired hook file(s)`,
  );
}
