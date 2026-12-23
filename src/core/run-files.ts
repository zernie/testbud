/**
 * The one lookup of a path in the tree a run left, for a file check: now on a
 * harness test's trace, later on an eval's run, whose files are read where the
 * agent ran. Both answer in one shape, `LookedUp`, so "there", "not there" and
 * "could not be read" are three answers on either.
 *
 * Pure.
 */
import { CannotTellError, cannotTellWhy } from "./cannot-tell-error.js";
import type { Trace } from "./eval-driver.js";
import type { Run, RunFile } from "./eval-kit/run.js";
import { futureArm } from "./future.js";

/** One path of a run's final tree, looked up. */
export type LookedUp =
  | { readonly path: string; readonly state: "present" | "absent" }
  | {
      readonly path: string;
      readonly state: "unreadable";
      readonly why: string;
    };

/** Why a trace could not read a file, or undefined for an error that is not about the file. */
function unreadableWhy(e: unknown): string | undefined {
  if (e instanceof CannotTellError) return cannotTellWhy(e);
  return e instanceof Error && "code" in e ? e.message : undefined;
}

function lookedUpNow(run: Pick<Trace, "file">, path: string): LookedUp {
  try {
    const text: unknown = run.file(path);
    if (text === null) return { path, state: "absent" };
    return typeof text === "string"
      ? { path, state: "present" }
      : { path, state: "unreadable", why: "`file` returned no text" };
  } catch (e) {
    const why = unreadableWhy(e);
    if (why === undefined) throw e;
    return { path, state: "unreadable", why };
  }
}

function lookedUp(path: string, file: RunFile): LookedUp {
  switch (file.state) {
    case "present":
    case "absent":
      return { path, state: file.state };
    case "unreadable":
      return { path, state: "unreadable", why: file.why };
    case "~future":
      return futureArm(file);
  }
}

/** `paths` in a trace's final tree, now. */
export const filesNow = (
  run: Pick<Trace, "file">,
  paths: readonly string[],
): readonly LookedUp[] => paths.map((p) => lookedUpNow(run, p));

/** `paths` in an eval run's final tree. */
export const filesLater = (
  run: Pick<Run, "file">,
  paths: readonly string[],
): Promise<readonly LookedUp[]> =>
  Promise.all(paths.map(async (p) => lookedUp(p, await run.file(p))));
