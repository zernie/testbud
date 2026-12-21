/**
 * The recorder's reach over `node:fs`: every function `fs` and `fs/promises`
 * export is either recorded as a read of its path or on the one excluded list
 * with its reason, and that list is the one `docs/eval-measurements.md` shows.
 * A function a newer Node adds fails here until it is classified, so an
 * unhooked read cannot replay a stale lock unnoticed.
 *
 * Each recorded name is CALLED under the built recorder on a path that does
 * not exist, and must leave that path in the record: a missing file looked
 * for is what makes the lock go stale when it appears.
 */
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as Schema from "effect/Schema";

import { RECORDED_FS, UNRECORDED_FS } from "./core/eval-fs-surface.js";

const DIST = resolve(import.meta.dirname, "..", "dist");
const DOCS = resolve(import.meta.dirname, "..", "docs", "eval-measurements.md");

/** The function-valued own names of a module object. */
function functionsOf(holder: object): readonly string[] {
  return Object.keys(holder).filter(
    (k) => typeof Reflect.get(holder, k) === "function",
  );
}

const excluded = new Set(Object.values(UNRECORDED_FS).flat());

describe("every fs function is recorded or excluded with a reason", () => {
  for (const [where, holder, recorded] of [
    ["fs", fs, RECORDED_FS.fs],
    ["fs/promises", fs.promises, RECORDED_FS.promises],
  ] as const) {
    it(where, () => {
      const names: readonly string[] = recorded;
      const unclassified = functionsOf(holder).filter(
        (n) => !names.includes(n) && !excluded.has(n),
      );
      // Guards: the P0 class — a path-taking call nobody classified replays.
      assert.deepEqual(unclassified, []);
      const both = recorded.filter((n) => excluded.has(n));
      assert.deepEqual(both, []);
    });
  }
});

/** Under the recorder: call each recorded name on a missing path, report which paths landed. */
const PROBE = `
import fs from "node:fs";
const slot = globalThis[Symbol.for("testbud.evalRecorder")];
const names = JSON.parse(process.argv[1]);
const base = "/testbud-probe-missing-" + process.pid + "/";
const swallow = (v) => {
  if (v && typeof v.catch === "function") v.catch(() => {});
  if (v && typeof v.on === "function") v.on("error", () => {});
};
const call = (holder, name, path, ...rest) => {
  try { swallow(holder[name](path, ...rest, () => {})); } catch {}
};
const out = { fs: {}, promises: {}, writeOpen: null };
for (const [where, holder] of [["fs", fs], ["promises", fs.promises]])
  for (const name of names[where]) {
    const path = base + where + "-" + name;
    // A second argument is a destination for a copy, a flag for an open.
    const second = name.startsWith("open") ? [] : [base + "dest-" + name];
    call(holder, name, path, ...second);
    out[where][name] = slot.reads.has(path);
  }
const w = base + "write-open";
try { fs.openSync(w, "w"); } catch {}
try { fs.openSync(w + "-a", "a"); } catch {}
out.writeOpen = slot.reads.has(w) || slot.reads.has(w + "-a");
await new Promise((r) => setTimeout(r, 20));
console.log(JSON.stringify(out));
`;

const ProbeOut = Schema.Struct({
  fs: Schema.Record(Schema.String, Schema.Boolean),
  promises: Schema.Record(Schema.String, Schema.Boolean),
  writeOpen: Schema.Boolean,
});

describe("the recorder", () => {
  const r = spawnSync(
    process.execPath,
    [
      "--import",
      resolve(DIST, "eval-code-recorder.mjs"),
      "--input-type=module",
      "-e",
      PROBE,
      JSON.stringify(RECORDED_FS),
    ],
    { encoding: "utf8" },
  );

  it("records the path of every name it claims, even when it is missing", () => {
    assert.equal(r.status, 0, r.stderr);
    const out = Schema.decodeUnknownSync(ProbeOut)(JSON.parse(r.stdout));
    const missed = [
      ...Object.entries(out.fs).flatMap(([n, ok]) => (ok ? [] : [`fs.${n}`])),
      ...Object.entries(out.promises).flatMap(([n, ok]) =>
        ok ? [] : [`fs.promises.${n}`],
      ),
    ];
    // Guards: `existsSync` on an absent path is a read: its appearing is a change.
    assert.deepEqual(missed, []);
    // Guards: an open for writing (a log the eval appends to) is not a read.
    assert.equal(out.writeOpen, false);
  });
});

describe("docs/eval-measurements.md", () => {
  it("names every excluded function", () => {
    const docs = readFileSync(DOCS, "utf8");
    const unnamed = [...excluded].filter((n) => !docs.includes(`\`${n}\``));
    // Guards: the excluded list a user reads is the list the test enforces.
    assert.deepEqual(unnamed, []);
  });
});
