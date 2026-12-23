/**
 * The machine side of the lock's tracked inputs, over a real temp project, a
 * hand-made recorded run and a small resolver (the recorder and Node's own
 * resolver run in src/eval-lock-tracking.test.ts): refusals, what is
 * recorded, and what `--check` finds moved or missing. Which reads are kept
 * is src/host/eval-reads.io.test.ts.
 */
import { afterEach, describe, it } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { keyOfUrl } from "./eval-code-files.io.js";
import { lockTrackingFor, type ResolverFor } from "./eval-tracked.io.js";
import { RECORDER_SLOT } from "../core/eval-recorder-slot.js";
import type { LockTracking, RecordedRun } from "../core/eval-tracked.js";

const setRecorded = (run: RecordedRun): void => {
  Reflect.set(globalThis, RECORDER_SLOT, run);
};
afterEach(() => {
  Reflect.deleteProperty(globalThis, RECORDER_SLOT);
});

const url = (path: string): string => pathToFileURL(path).href;

/** Relative specifiers from the importer, bare ones from the root's node_modules. */
const resolverFor: ResolverFor = (root) => ({
  resolve: (spec, parent) => {
    const to = spec.startsWith(".")
      ? new URL(spec, parent)
      : pathToFileURL(join(root, "node_modules", spec, "i.js"));
    return existsSync(to) ? to.href : undefined;
  },
  keyOf: (u) => keyOfUrl(u, root),
});

/** A project: an eval file, a module it imports, a package, data and a dotfile. */
function project(git: boolean): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "testbud-tracked-")));
  if (git) {
    writeFileSync(join(dir, "package.json"), "{}");
    spawnSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(join(dir, ".gitignore"), ".env\n");
  }
  mkdirSync(join(dir, "lib"));
  writeFileSync(join(dir, "lib", "a.mjs"), "export const a = 1;\n");
  mkdirSync(join(dir, "node_modules", "dep"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "dep", "package.json"), "{}");
  writeFileSync(join(dir, "node_modules", "dep", "i.js"), "1\n");
  writeFileSync(join(dir, "data.json"), "{}\n");
  writeFileSync(join(dir, ".env"), "SECRET=1\n");
  writeFileSync(
    join(dir, "x.eval.mjs"),
    `defineEval({ a: 1, assert: () => 1 });\n`,
  );
  return dir;
}

function recordedRun(dir: string): RecordedRun {
  const own = url(join(dir, "x.eval.mjs"));
  return {
    hooks: true,
    unresolved: [],
    edges: [
      ["", own, own, "import"],
      [own, "./lib/a.mjs", url(join(dir, "lib", "a.mjs")), "import"],
      [own, "dep", url(join(dir, "node_modules", "dep", "i.js")), "import"],
    ],
    reads: new Map([
      [join(dir, "data.json"), new Set([own])],
      [join(dir, ".env"), new Set([own])],
      [join(dir, "gone.json"), new Set([own])],
    ]),
    env: new Map([["OTHER", new Set([own])]]),
    envEnumerated: new Set(),
    startFrom: () => undefined,
  };
}

/** Why `readiness` is not ready, or "" when it is. */
const whyOf = (t: {
  readonly readiness: LockTracking["readiness"];
}): string => {
  const r = t.readiness();
  return r.kind === "ready" ? "" : `${r.kind}: ${r.why}`;
};

describe("readiness", () => {
  it("with no recorder loaded, refuses and says how to run it", () => {
    const dir = project(false);
    try {
      assert.match(
        whyOf(lockTrackingFor(join(dir, "x.eval.mjs"))),
        /^refused: .*testbud eval --update/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("on a Node without registerHooks, records untracked and names the version that tracks", () => {
    const dir = project(false);
    try {
      setRecorded({ ...recordedRun(dir), hooks: false });
      const t = lockTrackingFor(join(dir, "x.eval.mjs"));
      // Guards (P1): Node 22.12-22.14 is inside engines, so it is untracked, never refused.
      assert.match(whyOf(t), /^untracked: .*Node 22\.15/);
      setRecorded(recordedRun(dir));
      assert.equal(whyOf(t), "");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it("records the closure, its resolutions, the reads and the declared env", () => {
  const dir = project(true);
  try {
    setRecorded(recordedRun(dir));
    const t = lockTrackingFor(join(dir, "x.eval.mjs"), resolverFor);
    const { tracked, notes } = t.record(["THRESHOLD"]);
    assert.deepEqual(Object.keys(tracked.code), [
      "lib/a.mjs",
      "pkg:dep@unknown/i.js",
      "x.eval.mjs",
    ]);
    assert.deepEqual(
      tracked.imports.map((i) => `${i.from} ${i.specifier} ${i.to}`),
      [
        "x.eval.mjs ./lib/a.mjs lib/a.mjs",
        "x.eval.mjs dep pkg:dep@unknown/i.js",
      ],
    );
    assert.deepEqual(Object.keys(tracked.reads), ["data.json"]);
    assert.deepEqual(tracked.absent, ["gone.json"]);
    assert.ok(notes.some((n) => n.includes(".env")));
    assert.deepEqual(Object.keys(tracked.env), ["THRESHOLD"]);
    assert.deepEqual(tracked.envUnlocked, ["OTHER"]);
    assert.deepEqual(t.drift(tracked, ["THRESHOLD"]), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("`--check` names each moved, missing or appeared input, never an assert edit", () => {
  const dir = project(true);
  try {
    setRecorded(recordedRun(dir));
    const t = lockTrackingFor(join(dir, "x.eval.mjs"), resolverFor);
    const { tracked } = t.record(["THRESHOLD"]);
    writeFileSync(
      join(dir, "x.eval.mjs"),
      `defineEval({ a: 1, assert: () => 2 });\n`,
    );
    assert.deepEqual(
      t.drift(tracked, ["THRESHOLD"]),
      [],
      "an assert edit is not drift",
    );

    writeFileSync(join(dir, "lib", "a.mjs"), "export const a = 2;\n");
    rmSync(join(dir, "data.json"));
    writeFileSync(join(dir, "gone.json"), "{}\n");
    rmSync(join(dir, "node_modules"), { recursive: true });
    const lines = t.drift(tracked, ["THRESHOLD"]);
    // Guards: a package that no longer resolves is named by its import, not searched for.
    for (const key of ["lib/a.mjs", "data.json", "gone.json", '"dep"'])
      assert.ok(
        lines.some((l) => l.includes(key)),
        key,
      );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("a process that cannot resolve again says which command can", () => {
  const dir = project(false);
  try {
    setRecorded(recordedRun(dir));
    const t = lockTrackingFor(join(dir, "x.eval.mjs"), () => undefined);
    const { tracked } = t.record([]);
    assert.ok(
      t.drift(tracked, []).some((l) => l.includes("testbud eval --check")),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("records an enumeration of process.env by the eval's own code as one note", () => {
  const dir = project(false);
  try {
    const own = url(join(dir, "x.eval.mjs"));
    setRecorded({ ...recordedRun(dir), envEnumerated: new Set([own]) });
    const { tracked, notes } = lockTrackingFor(join(dir, "x.eval.mjs")).record(
      [],
    );
    assert.equal(tracked.envEnumerated, true);
    assert.ok(notes.some((n) => n.includes("enumerates process.env")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("with no recorded run, records only the eval file itself", () => {
  const dir = project(false);
  try {
    const { tracked } = lockTrackingFor(join(dir, "x.eval.mjs")).record([]);
    assert.deepEqual(Object.keys(tracked.code), ["x.eval.mjs"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
