/**
 * Where a call made while an eval file loads stands: in the file itself, or in
 * another file it imports. Read off the call stack by `src/eval-program.ts`, so
 * an eval the file declares and does not export is named, and one a shared
 * module declares for its own use is not.
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getCallSites, type CallSiteObject } from "node:util";

import type { CallSite } from "../core/eval-load-phase.js";

/** The frames of the module loader start here: past the first one, the stack is another file's import. */
const LOADER = "node:internal/modules";

/** Deep enough for a definition built through a few helpers. */
const FRAMES = 100;

/** The source file of a frame, or undefined for one with none (an eval, a built-in). */
function pathOf({ scriptName }: Readonly<CallSiteObject>): string | undefined {
  if (!scriptName.startsWith("file:"))
    return scriptName.startsWith("/") ? scriptName : undefined;
  // A loader may add a query to the URL it hands Node.
  return fileURLToPath(scriptName.split(/[?#]/u)[0] ?? scriptName);
}

/**
 * Whether the running call was made from `file`'s own code, and on which line.
 * The line is given for JavaScript only: a TypeScript file runs as what its
 * loader made of it, whose lines are not the author's.
 */
export function calledFrom(file: string): CallSite | undefined {
  const entry = realpathSync(resolve(file));
  const frames = getCallSites(FRAMES);
  const loader = frames.findIndex((f) => f.scriptName.startsWith(LOADER));
  const own = frames
    .slice(0, loader < 0 ? frames.length : loader)
    .find((f) => pathOf(f) === entry);
  if (own === undefined) return undefined;
  return /\.[cm]?js$/u.test(entry) ? { line: own.lineNumber } : {};
}
