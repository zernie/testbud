/**
 * Which hook files Claude Code runs, held to the real program: a session in a
 * repository, and one with that repository installed as a plugin.
 *
 * Every file registers a hook that writes its own path down, so the answer is
 * what ran. The expected side is testbud's own reading. When this fails, the
 * reading is wrong or stale: fix `./plugin-folders.ts`, not the case.
 *
 * WHAT IT DOES NOT COVER: hooks outside the repository (the user's own, a
 * managed one), and a plugin put into `.claude/skills/`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { afterAll, describe, expect } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { hookBlocksOf } from "../../hook-blocks.js";
import { diskView } from "../../host/disk-view.io.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { claudeCodeLayout } from "./layout.js";
import { startSession } from "./loaded-session.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";

const MANIFEST = ".claude-plugin/plugin.json";
const STANDARD = "hooks/hooks.json";
const SETTINGS = ".claude/settings.json";
const OTHER = "extra/other.json";

type Block = Readonly<Record<string, unknown>>;
type HookOf = (path: string) => Block;
/** Each file's content, given the block that writes that file's path down. */
type Repository = (hook: HookOf) => Readonly<Record<string, Block>>;

const named = { name: "x", version: "1.0.0" };
const settings = (hook: HookOf) => ({
  [SETTINGS]: { hooks: hook(SETTINGS) },
});
const standard = (hook: HookOf) => ({
  [STANDARD]: { hooks: hook(STANDARD) },
});
const other = (hook: HookOf) => ({ [OTHER]: { hooks: hook(OTHER) } });
const manifest = (hooks: unknown) => ({ [MANIFEST]: { ...named, hooks } });

const REPOSITORIES: Readonly<Record<string, Repository>> = {
  "no plugin, with the hook file of one": (h) => ({
    ...settings(h),
    ...standard(h),
  }),
  "a plugin with its hooks in both places": (h) => ({
    ...settings(h),
    ...standard(h),
    ...manifest(h(MANIFEST)),
  }),
  "a plugin whose manifest names another file": (h) => ({
    ...standard(h),
    ...other(h),
    ...manifest(`./${OTHER}`),
  }),
  "a plugin whose manifest names the standard file": (h) => ({
    ...settings(h),
    ...standard(h),
    ...manifest(`./${STANDARD}`),
  }),
  "a plugin whose manifest lists a file and a block": (h) => ({
    ...standard(h),
    ...other(h),
    ...manifest([`./${OTHER}`, h(MANIFEST)]),
  }),
};

const tmp = makeTmpDir("hook-loading");
afterAll(() => {
  cleanupTmpDir(tmp);
});

/** `repository` on disk, and the file its hooks write to. */
function laid(name: string, repository: Repository) {
  const at = join(tmp, name.replaceAll(" ", "-"));
  const [dir, log, empty] = ["repo", "log", "empty"].map((d) => join(at, d));
  const files = repository((path) => ({
    SessionStart: [
      { hooks: [{ type: "command", command: `echo ${path} >> '${log}'` }] },
    ],
  }));
  Object.entries(files).forEach(([path, content]) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), JSON.stringify(content));
  });
  mkdirSync(empty, { recursive: true });
  return { at, dir, log, empty };
}

const inOrder = (paths: readonly string[]): readonly string[] =>
  [...paths].sort((a, b) => a.localeCompare(b));

/** The paths the hooks of one session wrote down, each as often as it ran. */
function ranIn(
  { at, dir, log, empty }: ReturnType<typeof laid>,
  as: "project" | "plugin",
): readonly string[] {
  writeFileSync(log, "");
  startSession({
    home: join(at, `home-${as}`),
    ...(as === "project" ? { cwd: dir } : { cwd: empty, plugin: dir }),
  });
  return inOrder(readFileSync(log, "utf8").split("\n").filter(Boolean));
}

describe("the hooks that run are the ones testbud reads", () => {
  const it = testWithBinary(claudeCodeRuntime.agentBinary);
  for (const [name, repository] of Object.entries(REPOSITORIES))
    it(name, () => {
      const repo = laid(name, repository);
      const { loaded, notLoaded } = hookBlocksOf(diskView(repo.dir), {
        layout: claudeCodeLayout,
      });
      const readFor = (who: "project" | "plugin") =>
        inOrder(loaded.flatMap((b) => (b.declaredBy === who ? [b.file] : [])));
      // Guards (P0): a hook somebody runs, reported as dead or not reported.
      expect(ranIn(repo, "project")).toEqual(readFor("project"));
      if (existsSync(join(repo.dir, MANIFEST)))
        expect(ranIn(repo, "plugin")).toEqual(readFor("plugin"));
      // THE CONTROL: a session that ran nothing would agree with an empty reading.
      expect(loaded).not.toEqual([]);
      expect(notLoaded.map((n) => n.entry.path)).toEqual(
        existsSync(join(repo.dir, MANIFEST)) ? [] : [STANDARD],
      );
    });
});
