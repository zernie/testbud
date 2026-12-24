/**
 * What moves the lock's hash of a directory a run loads a copy of: what the
 * agent gets, and nothing git leaves out of it. On real git repositories.
 */
import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { CopiedDir } from "./eval-copied-dir.js";
import { copyHasher } from "./eval-copy-hash.js";
import { committedRepo } from "./eval-kit-workspace.test-support.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";

const drops: (() => void)[] = [];
afterAll(() => {
  drops.forEach((drop) => {
    drop();
  });
});

const LOCKS = "locks";

/** A plugin that is its own repository, with a build output git ignores. */
function builtPlugin() {
  const { dir, drop } = committedRepo({
    ".gitignore": "dist\nnode_modules\n",
    "skills/greet/SKILL.md": "---\nname: greet\ndescription: Greets.\n---\n",
  });
  drops.push(drop);
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  write("dist/out.js", "built");
  write("node_modules/dep/index.js", "dep");
  // A fresh hasher each time: one keeps what it hashed for its lock's lifetime.
  const hash = (copied: CopiedDir): string =>
    copyHasher(evalKitMachine, join(dir, LOCKS))(copied);
  return { dir, write, hash };
}

type Built = ReturnType<typeof builtPlugin>;

const SUBJECTS: readonly (readonly [
  string,
  (b: Built, includeIgnored?: readonly string[]) => string,
])[] = [
  [
    "a plugin",
    ({ dir, hash }, includeIgnored) =>
      hash(
        new CopiedDir(
          { extensions: [{ kind: "plugin", dir, includeIgnored }] },
          0,
        ),
      ),
  ],
  [
    "a project",
    ({ dir, hash }, includeIgnored) =>
      hash(new CopiedDir({ project: { dir, includeIgnored } }, "project")),
  ],
];

describe.each(SUBJECTS)("the lock's hash of %s", (_what, hashOf) => {
  it("moves with a file the run loads", () => {
    const b = builtPlugin();
    const before = hashOf(b);
    b.write("hooks/hooks.json", "{}");
    // Guards (P0): a changed directory is never replayed as the recorded one.
    expect(hashOf(b)).not.toBe(before);
  });

  it("stays when a file git ignores changes, and when the lock is written beside it", () => {
    const b = builtPlugin();
    const before = hashOf(b);
    b.write("dist/out.js", "rebuilt");
    b.write(`${LOCKS}/x.lock.json`, "{}");
    // Guards (P1): a lock recorded beside a local build is fresh in a clean
    // clone, and `--update` never makes stale the lock it writes.
    expect(hashOf(b)).toBe(before);
  });

  it("moves with the ignored paths it carries, and with what is in them", () => {
    const b = builtPlugin();
    const hashes = [
      hashOf(b),
      hashOf(b, ["dist"]),
      hashOf(b, ["node_modules"]),
    ];
    b.write("dist/out.js", "rebuilt");
    b.write("node_modules/dep/index.js", "dep 2");
    const rebuilt = [hashOf(b, ["dist"]), hashOf(b, ["node_modules"])];
    // Guards (P1): `includeIgnored` decides what the agent loads, so naming a
    // path or changing one it names is another run.
    expect(new Set([...hashes, ...rebuilt]).size).toBe(5);
  });
});

it("hashes a plugin the project carries as the project's copy holds it", () => {
  const { dir, write, hash } = builtPlugin();
  write("dist/tool/hooks.json", "{}");
  const extensions = [{ kind: "plugin" as const, dir: join(dir, "dist/tool") }];
  const project = { dir, includeIgnored: ["dist"] };
  // Guards: a plugin only the project's `includeIgnored` brings is found, not refused as empty.
  expect(hash(new CopiedDir({ project, extensions }, 0))).not.toBe(
    hash(new CopiedDir({ project, extensions }, "project")),
  );
});
