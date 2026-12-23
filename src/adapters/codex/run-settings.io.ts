/**
 * An eval run's settings, read back from the JSON file the engine laid for the
 * run (`AgentRunArgs.settingsFile`): Codex takes no settings file per run, so
 * they reach it as arguments (`./run-args.ts`).
 */
import { readFileSync } from "node:fs";

import type { CodexRunOptions } from "./run-args.js";

type Settings = NonNullable<CodexRunOptions["settings"]>;

/** The settings in `file`; none when the run has no file. */
export function runSettings(file: string | undefined): Settings | undefined {
  if (file === undefined) return undefined;
  const read: unknown = JSON.parse(readFileSync(file, "utf-8"));
  if (typeof read !== "object" || read === null || Array.isArray(read))
    throw new TypeError(`${file} does not hold a record of settings`);
  return Object.fromEntries(Object.entries(read));
}
