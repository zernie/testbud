/**
 * A tree's files as path → text: the world the instruction check reads to
 * say which instruction files a run's first request must carry.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Text over this size is listed without its text, as the workspace's world is. */
const WORLD_TEXT_LIMIT = 256 * 1024;

/**
 * The files under `root` as path → text (no `.git`, no `node_modules`, no
 * link followed): the world the instruction check reads. A file over 256 KB
 * is listed with no text.
 */
export function textFilesUnder(root: string): Readonly<Record<string, string>> {
  const text = (path: string): string => {
    const full = join(root, path);
    return statSync(full).size <= WORLD_TEXT_LIMIT
      ? readFileSync(full, "utf-8")
      : "";
  };
  const walk = (rel: string): readonly (readonly [string, string])[] =>
    readdirSync(join(root, rel), { withFileTypes: true }).flatMap((e) => {
      if (e.name === ".git" || e.name === "node_modules") return [];
      const path = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) return walk(path);
      return e.isFile() ? [[path, text(path)] as const] : [];
    });
  return Object.fromEntries(walk(""));
}
