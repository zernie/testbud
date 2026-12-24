/**
 * The Codex half of a harness-test world, all pure:
 *
 * - `prepareWorld`: a throwaway `CODEX_HOME` beside the copy whose
 *   `config.toml` trusts the copy (`[projects."<copy>"] trust_level =
 *   "trusted"`) and carries the test's user-layer settings. Measured on Codex
 *   0.153.0: without that trust entry, or with `--ignore-user-config`, no
 *   project hook runs and nothing says so. A `projects` key in the settings is
 *   refused, as is every key testbud sets above it.
 * - `declaredExtensions`: none. testbud reads no list of required extensions
 *   off a Codex project, so a copy declares none a run would fail to deliver.
 * - `observeHooks`: the plain-mode stderr status lines `hook: <Event>`, then
 *   `hook: <Event> Completed` or `hook: <Event> Blocked`. Human output, not a
 *   structured stream, so the grammar is this one function; a `hook: ` line
 *   outside it makes the whole fact unobservable ("the status-line format
 *   changed"), never a quiet empty list. Codex prints no exit code.
 * - `loadFacts`: `codex exec` prints no load list; a run reads its skills off
 *   what Codex sent the scripted model (`./offered-skills.ts`).
 */
import { join } from "node:path";

import type {
  HarnessWorld,
  HookFacts,
  HookFire,
  HookSignals,
  LoadFacts,
  PreparedWorld,
} from "../../core/harness-driver.js";
import { tomlSettingsCodec } from "../../core/settings-codec.js";
import { versionAtLeast } from "../../core/version-check.js";
import { codexTestRefusal } from "./run-args.js";
import { CODEX_HOOK_LINES_MIN } from "./runtime.js";

const HARNESS = "codex";

/** Where the run's `CODEX_HOME` lives: beside the copy, under the run dir. */
export const codexHomeOf = (world: Pick<HarnessWorld, "runDir">): string =>
  join(world.runDir, "codex-home");

/** The user-layer settings with `{cwd}` naming the copy. */
function settingsFor(world: HarnessWorld): Readonly<Record<string, unknown>> {
  const { userSettings } = world.options;
  if (userSettings === undefined) return {};
  const text = JSON.stringify(userSettings).replaceAll(
    "{cwd}",
    world.projectDir,
  );
  const parsed: unknown = JSON.parse(text);
  return typeof parsed === "object" && parsed !== null
    ? Object.fromEntries(Object.entries(parsed))
    : {};
}

/** Trust the copy in a throwaway `CODEX_HOME`; the settings go in its config. */
export function prepareWorld(world: HarnessWorld): PreparedWorld {
  const why = codexTestRefusal(world.options.userSettings, "userSettings");
  if (why !== undefined)
    return {
      kind: "adapter-refused",
      harness: HARNESS,
      why,
      cure: "leave that key out of the user settings",
    };
  const codexHome = codexHomeOf(world);
  const config = {
    ...settingsFor(world),
    projects: { [world.projectDir]: { trust_level: "trusted" } },
  };
  return {
    kind: "ready",
    writes: [
      {
        path: join(codexHome, "config.toml"),
        text: tomlSettingsCodec.render(config),
      },
    ],
    env: { CODEX_HOME: codexHome },
  };
}

/** A Codex project declares no extension testbud reads, so none can go undelivered. */
export function declaredExtensions(): readonly string[] {
  return [];
}

/** One `hook: ` status line, read; `undefined` when it is outside the grammar. */
type HookLine =
  | { readonly kind: "start"; readonly event: string }
  | { readonly kind: "end"; readonly event: string; readonly blocked: boolean };

const EVENT = /^[A-Za-z]{1,64}$/;

/** Read the text after `hook: `. */
function readHookLine(rest: string): HookLine | undefined {
  const words = rest.trim().split(" ");
  const [event = "", status = ""] = words;
  if (!EVENT.test(event) || words.length > 2) return undefined;
  if (words.length === 1) return { kind: "start", event };
  if (status === "Completed" || status === "Blocked")
    return { kind: "end", event, blocked: status === "Blocked" };
  return undefined;
}

const PREFIX = "hook: ";

/** Every `hook: ` line of `stderr`, read, or `undefined` if one is outside the grammar. */
export function readHookLines(stderr: string): readonly HookLine[] | undefined {
  const read = stderr
    .split("\n")
    .filter((line) => line.startsWith(PREFIX))
    .map((line) => readHookLine(line.slice(PREFIX.length)));
  return read.every((l) => l !== undefined)
    ? read.flatMap((l) => (l ? [l] : []))
    : undefined;
}

/** A finished hook (`Completed` / `Blocked`) as a fire. Codex reports no exit code. */
const fireOf = (line: HookLine): readonly HookFire[] =>
  line.kind === "end"
    ? [
        {
          name: line.event,
          event: line.event,
          exit: { reported: false },
          blocked: line.blocked,
          output: "",
        },
      ]
    : [];

/** Which hooks fired, from the version and the stderr status lines. */
export function observeHooks({
  stderr,
  version,
  declared,
}: HookSignals): HookFacts {
  const blind = (why: string): HookFacts => ({
    observable: false,
    declared,
    harness: HARNESS,
    why,
  });
  if (!versionAtLeast(version, CODEX_HOOK_LINES_MIN))
    return blind(
      `Codex ${version} predates the measured hook status lines (${CODEX_HOOK_LINES_MIN})`,
    );
  const lines = readHookLines(stderr);
  if (lines === undefined)
    return blind(
      "a `hook: ` status line did not parse: the status-line format changed",
    );
  return { observable: true, declared, fired: lines.flatMap(fireOf) };
}

const NO_LOAD_LIST = {
  observable: false,
  harness: HARNESS,
  why: "codex exec reports no load list",
} as const;

/** `codex exec` reports nothing it loaded. */
export function loadFacts(): LoadFacts {
  return { plugins: NO_LOAD_LIST, skills: NO_LOAD_LIST, agents: NO_LOAD_LIST };
}
