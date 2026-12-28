/**
 * The one way a test or an eval writes a file its author declared as text
 * (`project.files`, an overlay over `project.dir`, `env.home`).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Whether a new file holding `text` is executable. The base a run's changes
 * are read against asks it too, so a laid script is never the agent's edit.
 */
export const isScript = (text: string): boolean => text.startsWith("#!");

/** What a new file may be opened as, before the process's umask. */
const modeOf = (text: string): number => (isScript(text) ? 0o777 : 0o666);

/**
 * Write `text` at `path`, creating its parent directories. A new file that
 * starts with `#!` is executable: a declared file is only text, so nothing
 * else can say that a hook script is meant to start. A file already there (an
 * overlay over a copied project) keeps the mode it has on disk.
 */
export function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: modeOf(text) });
}
