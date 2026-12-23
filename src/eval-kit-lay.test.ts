/**
 * What a setup lays: the project directory a request names and each
 * extension, copied from a real git work tree by the code a scripted harness
 * test copies with; and the installs built from the copies, none left behind
 * when one of them cannot be installed.
 */
import { afterAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { makeTmpDir } from "./core/tmp-root.js";
import type { DirProject, Project } from "./core/project.js";
import type { Extension } from "./core/run-setup.js";
import { installsOf, laySetup } from "./eval-kit-lay.js";
import { memoryMachine } from "./eval-kit-tree.js";
import { committedRepo } from "./eval-kit-workspace.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";

/** A plugin dir with one skill, `greet`. */
function greetPlugin(): string {
  const dir = makeTmpDir("kit-plugin");
  mkdirSync(join(dir, "skills", "greet"), { recursive: true });
  writeFileSync(
    join(dir, "skills", "greet", "SKILL.md"),
    "---\nname: greet\ndescription: Greets.\n---\nbody\n",
  );
  return dir;
}

it("removes a stubbed plugin it built when a later one cannot be installed", () => {
  const removed: (string | undefined)[] = [];
  const machine = {
    ...evalKitMachine,
    remove: (paths: readonly (string | undefined)[]) => {
      removed.push(...paths);
      evalKitMachine.remove(paths);
    },
  };
  const missing = join(makeTmpDir("kit-none"), "missing");
  const request = {
    extensions: [greetPlugin(), missing].map((copy) => ({
      kind: "plugin" as const,
      dir: copy,
      copy,
    })),
    stubSkillBodies: true,
  };
  // Guards: a refused second plugin throws, and the first one's built package is not left on disk.
  expect(() => installsOf(machine, request)).toThrow();
  const built = removed.find((p) => p !== undefined);
  expect(built !== undefined && !existsSync(built)).toBe(true);
});

/** What a run whose project is `project` starts with, of these four files. */
const laidFrom = (project: Project) => {
  const { cwd } = laySetup(
    evalKitMachine,
    { project },
    { base: evalKitMachine.tree(), workspace: () => undefined },
  );
  const of = (path: string): string => {
    const at = evalKitMachine.readFile(join(cwd, path));
    return at.state === "present" ? at.text : at.state;
  };
  return ["a.txt", "new.txt", "dist/out.js", "over.txt"].map(of);
};

describe("a request's project directory", () => {
  const { dir, drop } = committedRepo({
    "a.txt": "committed",
    ".gitignore": "dist\n",
  });
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist", "out.js"), "built");
  writeFileSync(join(dir, "a.txt"), "edited");
  writeFileSync(join(dir, "new.txt"), "untracked");
  afterAll(drop);

  it.each<[string, Partial<DirProject>, readonly string[]]>([
    ["the work tree as it is", {}, ["edited", "untracked", "absent", "absent"]],
    [
      "an ignored path it names",
      { includeIgnored: ["dist"] },
      ["edited", "untracked", "built", "absent"],
    ],
    [
      "files written over the copy",
      { overlay: { "a.txt": "over", "over.txt": "x" } },
      ["over", "untracked", "absent", "x"],
    ],
    [
      "the commit it names",
      { ref: "HEAD" },
      ["committed", "absent", "absent", "absent"],
    ],
  ])("copies %s", (_what, options, files) => {
    // Guards (P0): each word changes the tree the agent starts in, and none is dropped.
    expect(laidFrom({ dir, ...options })).toEqual(files);
  });

  it("is never the directory itself", () => {
    laidFrom({ dir, overlay: { "a.txt": "over" } });
    // Guards (P0): a run writes in its copy, never in the author's work tree.
    expect(readFileSync(join(dir, "a.txt"), "utf-8")).toBe("edited");
  });

  it("is refused where it cannot be copied", () => {
    const at = join(dir, "missing");
    expect(() => laidFrom({ dir: at })).toThrow(/could not be copied/);
  });
});

/** `setup` laid under a fresh base on this machine's disk. */
const laid = (
  setup: Parameters<typeof laySetup>[1],
  machine = evalKitMachine,
) =>
  laySetup(machine, setup, {
    base: machine.tree(),
    workspace: () => undefined,
  });

/** A repository with a plugin, `tool`, that holds an ignored build output, and one git ignores whole, `dist`. */
function toolRepo() {
  const { dir, drop } = committedRepo({
    ".gitignore": "dist\n",
    "tool/plugin.txt": "committed",
  });
  mkdirSync(join(dir, "tool", "dist"));
  writeFileSync(join(dir, "tool", "dist", "out.js"), "built");
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist", "plugin.txt"), "built");
  writeFileSync(join(dir, "tool", "plugin.txt"), "edited");
  const tool = { kind: "plugin", dir: join(dir, "tool") } as const;
  return { dir, drop, tool };
}

describe("a setup's extensions", () => {
  const { dir, drop, tool } = toolRepo();
  afterAll(drop);
  const built = { ...tool, includeIgnored: ["dist"] };

  it.each<[string, Project | undefined]>([
    ["beside the project", undefined],
    ["inside the project's own tree", { dir }],
  ])("are copied, an ignored path only when named, %s", (_where, project) => {
    const [plain] = laid({ project, extensions: [tool] }).extensions;
    const [carried] = laid({ project, extensions: [built] }).extensions;
    const has = (copy: string | undefined, rel: string): boolean =>
      existsSync(join(copy ?? "none", rel));
    // Guards (P0): a run never loads the author's own dir, which it could write in.
    expect([plain?.copy, carried?.copy]).not.toContain(tool.dir);
    expect(has(plain?.copy, "plugin.txt")).toBe(true);
    // Guards (P0): an ignored build output is loaded by an eval exactly when a harness test loads it.
    expect(has(plain?.copy, "dist/out.js")).toBe(false);
    expect(has(carried?.copy, "dist/out.js")).toBe(true);
  });

  it("inside the project's tree are the project's own copy of them, at its commit", () => {
    const { cwd, extensions } = laid({
      project: { dir, ref: "HEAD" },
      extensions: [tool],
    });
    // Guards: a run at a commit loads the plugin of that commit.
    expect(extensions.map((e) => e.copy)).toEqual([join(cwd, "tool")]);
    expect(readFileSync(join(cwd, "tool", "plugin.txt"), "utf-8")).toBe(
      "committed",
    );
  });
});

describe("a setup's extensions that cannot be loaded, or not here", () => {
  const { dir, drop, tool } = toolRepo();
  afterAll(drop);

  it.each<[string, Extension, RegExp]>([
    [
      "one git ignores whole",
      { kind: "plugin", dir: join(dir, "dist") },
      /holds no file.*includeIgnored/,
    ],
    [
      "an ignored path git tracks",
      { ...tool, includeIgnored: ["plugin.txt"] },
      /tracked by git/,
    ],
    [
      "an ignored path that leaves it",
      { ...tool, includeIgnored: ["../dist"] },
      /not a relative path inside the copy/,
    ],
  ])("refuse %s", (_what, extension, why) => {
    // Guards (P0): a plugin whose copy is empty is never measured as one that did nothing.
    expect(() => laid({ extensions: [extension] })).toThrow(why);
  });

  it("are refused on a machine that cannot copy, where literal files still work", () => {
    const machine = memoryMachine();
    const files = { "a.txt": "x" };
    const { cwd } = laid({ project: { files } }, machine);
    expect(machine.readFile(join(cwd, "a.txt")).state).toBe("present");
    // Guards: a runner with no copier never loads the author's dir instead.
    expect(() => laid({ extensions: [tool] }, machine)).toThrow(
      /no way to copy/,
    );
  });

  it("of a kind only a harness knows are copied and left to it", () => {
    const own = { kind: "acme:pack" as const, dir: tool.dir };
    const { extensions } = laid({ extensions: [own] });
    expect(extensions).toMatchObject([{ kind: "acme:pack" }]);
    expect(installsOf(evalKitMachine, { extensions })).toEqual([]);
  });
});
