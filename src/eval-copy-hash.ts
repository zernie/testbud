/**
 * What an eval lock hashes of a directory a run loads a COPY of: the copy,
 * laid by the code that lays a run's (`./eval-kit-lay.ts`), never the
 * author's directory. So a file git ignores moves no lock unless
 * `includeIgnored` carries it to the agent, and a clean clone hashes as the
 * machine that recorded the lock does.
 */
import { isAbsolute, join, relative, resolve } from "node:path";

import type { KitRunMachine } from "./core/eval-kit/machine.js";
import { sha256short } from "./core/hash.js";
import { hashDir } from "./dir-hash.js";
import { copiedDir, namedDir, type CopiedDir } from "./eval-copied-dir.js";
import { laySetup, type LaidSetup } from "./eval-kit-lay.js";
import { kept } from "./eval-kit-workspace.js";

/** A directory as laid: where its author keeps it, its copy, the ignored paths it carries. */
interface Laid {
  readonly source: string;
  readonly copy: string;
  readonly carried: readonly string[];
}

/** `dir`, in its setup as `laid`. */
function laidDir(dir: CopiedDir, { cwd, extensions }: LaidSetup<void>): Laid {
  const { dir: source, includeIgnored: carried = [] } = namedDir(dir);
  const copy = dir.of === "project" ? cwd : extensions.at(dir.of)?.copy;
  if (source === undefined || copy === undefined)
    throw new Error("the lock names a directory its setup does not hold");
  return { source: resolve(source), copy, carried };
}

/** `lockDir` as it lies in the copy of `source`, or undefined outside it. */
function lockDirIn(
  { source, copy }: Laid,
  lockDir: string,
): string | undefined {
  const rel = relative(source, resolve(lockDir));
  return rel === "" || rel.startsWith("..") || isAbsolute(rel)
    ? undefined
    : join(copy, rel);
}

/** The content of a copy, each path it carries named: `hashDir` skips a `node_modules`. */
function contentOf({ copy, carried }: Laid): string {
  const whole = hashDir(copy);
  if (carried.length === 0) return whole;
  const each = carried.map((path) => `${path}:${hashDir(join(copy, path))}`);
  return sha256short([whole, ...each].join("\n"));
}

/**
 * The hash of a copied directory, made on `m` and removed again, without
 * `lockDir`, which the lock itself writes. Each is made once.
 */
export function copyHasher(
  m: KitRunMachine,
  lockDir: string,
): (dir: unknown) => string {
  const known = new Map<string, string>();
  const hashed = (dir: CopiedDir): string => {
    const base = m.tree();
    try {
      const at = { base, workspace: () => undefined };
      const laid = laidDir(dir, laySetup(m, dir.setup, at));
      m.remove([lockDirIn(laid, lockDir)]);
      return contentOf(laid);
    } finally {
      m.remove([base]);
    }
  };
  return (value) => {
    const dir = copiedDir(value);
    return kept(known, JSON.stringify(dir), () => hashed(dir));
  };
}
