/**
 * Which root folders Claude Code reads, through a whole scan. A root `skills/`,
 * `agents/` or `commands/` is a plugin's; in a repository that is no plugin it
 * is an ordinary folder. That Claude Code agrees is held by
 * `../../loading-oracle.real-agent.test.ts`.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { excludeSet } from "../../exclude.js";
import { diskView } from "../../host/disk-view.io.js";
import { findUntestedSurfaces } from "../../test-coverage.js";
import { scanOne } from "../../testing/scan-one.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";

const MANIFEST = ".claude-plugin/plugin.json";
const MARKETPLACE = ".claude-plugin/marketplace.json";

const HEADER =
  "---\nname: x\ndescription: Use when asked for x.\n---\n\nDo it.\n";
const SKILL = "skills/x/SKILL.md";
const AGENT = "agents/x.md";
const COMMAND = "commands/x.md";
const PARTS = [SKILL, AGENT, COMMAND];
const parts = (at = ""): Readonly<Record<string, string>> =>
  Object.fromEntries(PARTS.map((path) => [join(at, path), HEADER]));

const listing = (...entries: readonly object[]): string =>
  JSON.stringify({ name: "m", owner: { name: "o" }, plugins: entries });

const made: string[] = [];
afterEach(() => {
  made.splice(0).forEach(cleanupTmpDir);
});

function repo(files: Readonly<Record<string, string>>): string {
  const dir = makeTmpDir("plugin-folders");
  made.push(dir);
  Object.entries({ ...files, ".git/HEAD": "ref: refs/heads/main\n" }).forEach(
    ([path, text]) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    },
  );
  return dir;
}

/** What one scan reads and what it leaves, by path. */
function split(dir: string, roots: readonly string[] = []) {
  const r = scanOne(diskView(dir), claudeCodeAdapter, { roots });
  return {
    read: [
      ...[...r.skills, ...r.agents].map((s) => s.path),
      ...Array.from({ length: r.commands }, () => COMMAND),
    ],
    left: (r.notLoadedSurfaces ?? []).map((s) => s.entry.path),
  };
}
const ALL_READ = { read: PARTS, left: [] };
const ALL_LEFT = { read: [], left: PARTS };

describe("root folders of a repository that is no plugin", () => {
  it.each([
    ["nothing names a plugin", {}],
    [
      "a marketplace lists plugins in other folders",
      { [MARKETPLACE]: listing({ name: "p", source: "./plugins/p" }) },
    ],
    [
      "a marketplace lists only plugins kept elsewhere",
      {
        [MARKETPLACE]: listing({
          name: "p",
          source: { source: "github", repo: "o/p" },
        }),
      },
    ],
  ])("are reported, not graded: %s", (_, claim) => {
    // Guards: ordinary documents graded as broken agents and skills (#1544).
    expect(split(repo({ ...parts(), ...claim }))).toEqual(ALL_LEFT);
  });

  it("says why, and how to have them read", () => {
    const r = scanOne(diskView(repo(parts())), claudeCodeAdapter);
    for (const { why } of r.notLoadedSurfaces ?? []) {
      expect(why).toContain(MANIFEST);
      expect(why).toContain('"roots": ["."]');
    }
  });

  it("are no surface for a test to cover", () => {
    const dir = repo(parts());
    const { layout } = claudeCodeAdapter;
    // Guards: `lint` asking for tests of what `audit` says never loads.
    expect(
      findUntestedSurfaces(diskView(dir), { basePath: dir, layout }).total,
    ).toBe(0);
  });

  it("are read when the owner declares the repository's root", () => {
    expect(split(repo(parts()), ["."])).toEqual(ALL_READ);
  });

  it("declaring the root reads the project's own folders once", () => {
    const own = ".claude/skills/y/SKILL.md";
    expect(split(repo({ ...parts(), [own]: HEADER }), ["."]).read).toEqual(
      expect.arrayContaining([own, ...PARTS]),
    );
    expect(split(repo({ [own]: HEADER }), ["."]).read).toEqual([own]);
  });
});

describe("root folders of a plugin keep their grade", () => {
  it.each([
    ["its manifest", { [MANIFEST]: '{"name":"p"}' }],
    ["a manifest that does not parse", { [MANIFEST]: "{" }],
    [
      "a marketplace entry",
      { [MARKETPLACE]: listing({ name: "p", source: "./" }) },
    ],
  ])("named by %s", (_, claim) => {
    // Guards (P0): a real plugin that silently loses its grade.
    expect(split(repo({ ...parts(), ...claim }))).toEqual(ALL_READ);
  });

  it("listed by a marketplace above it, with no manifest of its own", () => {
    const dir = repo({
      ...parts("plugins/p"),
      [MARKETPLACE]: listing({ name: "p", source: "./plugins/p" }),
    });
    // Guards (P0): `audit plugins/p`, the command the root's own audit prints.
    expect(split(join(dir, "plugins/p"))).toEqual(ALL_READ);
  });

  it("only the vendor-neutral manifest, and not another tool's plugin.json", () => {
    const $schema =
      "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
    const neutral = JSON.stringify({ $schema, name: "p" });
    // Guards: docs/for-plugin-authors.md, "no flag, no config".
    expect(split(repo({ ...parts(), "plugin.json": neutral }))).toEqual(
      ALL_READ,
    );
    expect(split(repo({ ...parts(), "plugin.json": '{"name":"p"}' }))).toEqual(
      ALL_LEFT,
    );
  });

  it("a folder of skills whose entry is one plugin each", () => {
    const dir = repo({
      [SKILL]: HEADER,
      [MARKETPLACE]: listing({ name: "x", source: "./skills/x" }),
    });
    expect(split(dir)).toEqual({ read: [SKILL], left: [] });
  });

  it("a skill the project links to from its own folder", () => {
    const dir = repo({ [SKILL]: HEADER });
    mkdirSync(join(dir, ".claude/skills"), { recursive: true });
    symlinkSync("../../skills/x", join(dir, ".claude/skills/x"));
    const { layout } = claudeCodeAdapter;
    // Guards: a skill in use dropped from what a test must cover.
    expect(
      findUntestedSurfaces(diskView(dir), { basePath: dir, layout }).total,
    ).toBeGreaterThan(0);
    expect(split(dir).left).toEqual([]);
  });
});

// Guards: a copy graded a second time, and reported as a clash with itself.
it("a copy of the project's own skill is not read a second time", () => {
  const own = ".claude/skills/x/SKILL.md";
  expect(split(repo({ [own]: HEADER, [SKILL]: HEADER }))).toEqual({
    read: [own],
    left: [SKILL],
  });
});

describe("a root the owner names below one of these folders", () => {
  it("is read, and the rest of the folder is not", () => {
    // Guards: a folder the owner named in the config, reported as not loaded.
    const own = "agents/team/agents/y.md";
    const dir = repo({ [AGENT]: HEADER, [own]: HEADER });
    const { read, left } = split(dir, ["agents/team"]);
    expect(read).toEqual([own]);
    // TODO(#725): the file is listed through both folders, so `left` names the repeat too.
    expect(left).toContain(AGENT);
  });
});

describe("the hooks of a repository", () => {
  const HOOKS = "hooks/hooks.json";
  const SETTINGS = ".claude/settings.json";
  const block = (command: string) => ({
    Stop: [{ hooks: [{ type: "command", command }] }],
  });
  const files = {
    [HOOKS]: JSON.stringify({ hooks: block("echo a") }),
    [SETTINGS]: JSON.stringify({ hooks: block("echo b") }),
  };

  /** The files a scan reads a hook in, and what it says is not loaded. */
  function hooksOf(dir: string, options: Parameters<typeof scanOne>[2] = {}) {
    const r = scanOne(diskView(dir), claudeCodeAdapter, options);
    return {
      // Every line here is hand-written, so both lists hold the same files.
      read: r.handWrittenHooks.map((h) => h.file),
      left: (r.notLoadedSurfaces ?? []).map((s) => [s.surface, s.entry.path]),
    };
  }

  it("are the settings' where it is no plugin, and the other file is named", () => {
    // Guards (#1566): hooks nobody runs counted, and the ones that run called hidden.
    expect(hooksOf(repo(files))).toEqual({
      read: [SETTINGS],
      left: [["hook", HOOKS]],
    });
  });

  it("are every place it registers them in where it is one", () => {
    const own = JSON.stringify({ name: "p", hooks: block("echo c") });
    // Guards (#1561): `hooks/hooks.json` dropped because the manifest has hooks too.
    expect(hooksOf(repo({ ...files, [MANIFEST]: own }))).toEqual({
      read: [MANIFEST, HOOKS, SETTINGS],
      left: [],
    });
  });

  it("are read as a plugin's when the owner declares the root", () => {
    expect(hooksOf(repo(files), { roots: ["."] })).toEqual({
      read: [HOOKS, SETTINGS],
      left: [],
    });
  });

  it("leave an excluded file out of the report", () => {
    const dir = repo(files);
    const excludes = excludeSet(dir, ["hooks/**"]);
    expect(hooksOf(dir, { excludes }).left).toEqual([]);
  });
});
