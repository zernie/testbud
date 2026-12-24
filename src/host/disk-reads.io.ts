/**
 * The disk's answers to {@link FileView}'s questions about one path, each a
 * typed outcome instead of a throw. Apart from `disk-view.io.ts` so that a
 * reader on a hook's path does not load `glob`.
 */
import {
  lstatSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  statSync,
  type Stats,
} from "node:fs";
import { join } from "node:path";

import type {
  EntryOutcome,
  LinkTarget,
  ListOutcome,
  ReadOutcome,
  ViewEntry,
} from "../core/file-view.js";

/** Codes that mean "nothing is there", not "something is there and fails". */
const ABSENT = new Set(["ENOENT", "ENOTDIR"]);

function codeOf(e: unknown): string {
  return e instanceof Error && "code" in e && typeof e.code === "string"
    ? e.code
    : "EUNKNOWN";
}

type Failure =
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable"; readonly code: string };

function failure(e: unknown): Failure {
  const code = codeOf(e);
  return ABSENT.has(code) ? { kind: "missing" } : { kind: "unreadable", code };
}

/** What a link points at, through the link; `dangling` when it resolves nowhere. */
function linkTarget(path: string): LinkTarget {
  try {
    const st = statSync(path);
    const real = realpathSync(path);
    if (st.isFile()) return { kind: "file", size: st.size, real };
    return st.isDirectory() ? { kind: "dir", real } : { kind: "other", real };
  } catch {
    return { kind: "dangling" };
  }
}

function viewEntry(path: string, st: Readonly<Stats>): ViewEntry {
  if (st.isSymbolicLink())
    return {
      kind: "symlink",
      target: readlinkSync(path),
      resolved: linkTarget(path),
    };
  if (st.isFile()) return { kind: "file", size: st.size };
  return st.isDirectory() ? { kind: "dir" } : { kind: "other" };
}

export function entry(path: string): EntryOutcome {
  try {
    return { kind: "present", entry: viewEntry(path, lstatSync(path)) };
  } catch (e) {
    return failure(e);
  }
}

export function list(dir: string): ListOutcome {
  try {
    const names = readdirSync(dir);
    return {
      kind: "entries",
      entries: names.flatMap((name) => {
        const at = entry(join(dir, name));
        return at.kind === "present" ? [{ name, entry: at.entry }] : [];
      }),
    };
  } catch (e) {
    return codeOf(e) === "ENOTDIR" ? { kind: "not-a-dir" } : failure(e);
  }
}

export function read(path: string): ReadOutcome {
  try {
    return { kind: "text", text: readFileSync(path, "utf8") };
  } catch (e) {
    return codeOf(e) === "EISDIR" ? { kind: "not-a-file" } : failure(e);
  }
}

export function realpath(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}
