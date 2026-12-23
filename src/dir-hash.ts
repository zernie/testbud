/**
 * The content digest of a directory tree (`hashDir`), and the directories no
 * digest or snapshot of a tree walks into (`SKIP_DIRS`). Read by the eval
 * cache, the eval spec lock and the selection lock.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { sha256short, type SHA256Hash } from "./core/hash.js";

/** Directories a tree digest or snapshot never walks into. */
export const SKIP_DIRS: ReadonlySet<string> = new Set(["node_modules", ".git"]);

/**
 * Content digest of a directory: a lexicographically-sorted list of
 * `relativePath:contentHash` for every file, hashed to one value. Editing,
 * adding, removing, or moving any file changes the digest. It hashes file
 * CONTENT (not mtime — CI checkouts reset mtimes, the classic stale-cache
 * anti-pattern) and includes the relative path (so a rename invalidates and two
 * files can't swap contents undetected). A flat sorted list, NOT a Merkle tree —
 * sufficient at plugin-dir scale; the tree's incremental-recompute payoff isn't
 * worth the complexity here (cf. Bazel/Turborepo hash content per file).
 * A path that is one file is that file's content.
 */
export function hashDir(dir: string): SHA256Hash {
  const root = resolve(dir);
  if (statSync(root).isFile()) return sha256short(readFileSync(root));
  const parts: string[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d).sort()) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = join(d, entry);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (st.isFile())
        parts.push(
          `${relative(root, full)}:${sha256short(readFileSync(full))}`,
        );
    }
  };
  walk(root);
  return sha256short(parts.join("\n"));
}
