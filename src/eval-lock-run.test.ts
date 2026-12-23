/**
 * `withEvalLock` (`./eval-lock-run.ts`): when `--update` may write a lock and
 * when `--check` may answer from one. The measurement is a counted stand-in,
 * so "refused before the first run" is read off the count. The lock over a
 * real measurement is in `./eval-lock-wiring.test.ts`.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";

import type { TrackedInputs } from "./core/eval-tracked.js";
import { withLockTracking, type LockTracking } from "./core/lock-tracking.js";
import type { Notice } from "./core/notice.js";
import { tallyServed } from "./core/served-tally.js";
import { vocab as v } from "./core/spec-encode.js";
import { makeTmpDir } from "./core/tmp-root.js";
import { withEvalLock, type ResolvedLock } from "./eval-lock-run.js";
import {
  LOCK_VERSION,
  lockPath,
  readLock,
  type LockMode,
} from "./eval-lock.js";
import { lockWarning } from "./eval-notices.js";
import { DISK_SPEC_IO, SpecValueRefusalError } from "./eval-spec-lock.js";

const NAME = "a named eval";
const REPORT = { score: 1 };
const TRACKED: TrackedInputs = {
  code: { "x.eval.mjs": "aaaa" },
  reads: { "data.json": "bbbb" },
  env: { THRESHOLD: "cccc" },
  envUnlocked: ["OTHER_KNOB"],
  imports: [],
  unresolved: [],
  absent: [],
  envEnumerated: false,
};

/** The machine's tracking, ready to record {@link TRACKED} unless `over` says otherwise. */
const tracking = (over: Partial<LockTracking> = {}): LockTracking => ({
  readiness: () => ({ kind: "ready" }),
  record: () => ({ tracked: TRACKED, notes: ["tracks data.json"] }),
  drift: () => [],
  ...over,
});

const cannotRecord = (kind: "untracked" | "refused", why: string) =>
  tracking({ readiness: () => ({ kind, why }) });

type LockArgs = Parameters<typeof withEvalLock<typeof REPORT>>[0];

/** One lock folder, how many times the measurement ran, and what was notified. */
function lockAt() {
  const dir = makeTmpDir("lock-run");
  const seen: { runs: number; notices: Notice[] } = { runs: 0, notices: [] };
  const lock = (mode: LockMode): ResolvedLock => ({
    mode,
    dir,
    evalApiVersion: 1,
    env: ["THRESHOLD"],
  });
  const run = (mode: LockMode, over: Partial<LockArgs> = {}) =>
    withEvalLock(
      {
        name: NAME,
        inputs: { prompt: "p" },
        spec: { field: v.data(), value: { a: 1 }, io: DISK_SPEC_IO },
        model: "acme-1-20260101",
        lock: lock(mode),
        served: () => tallyServed([]),
        notify: (n) => seen.notices.push(n),
        ...over,
      },
      () => {
        seen.runs += 1;
        return Promise.resolve(REPORT);
      },
    );
  return { dir, seen, run };
}

it("an update that cannot record its inputs is refused before the first run", async () => {
  const at = lockAt();
  await expect(
    withLockTracking(cannotRecord("refused", "no recorder loaded"), () =>
      at.run("update"),
    ),
  ).rejects.toThrow("no recorder loaded");
  // Guards: nothing is paid for a lock that could not be written honestly.
  expect(at.seen.runs).toBe(0);
  expect(readLock(at.dir, NAME)).toBeNull();
});

it("an update that can only record untracked writes the lock and says why, once", async () => {
  const at = lockAt();
  const why = "recorded WITHOUT tracking: needs a newer Node";
  await withLockTracking(cannotRecord("untracked", why), () =>
    at.run("update"),
  );
  // Guards (P1): an older Node inside the engines range is never refused.
  expect(readLock(at.dir, NAME)).toMatchObject({ report: REPORT });
  expect(readLock(at.dir, NAME)?.tracked).toBeUndefined();
  // Guards: one warning names the cure, and no generic one repeats it.
  expect(
    at.seen.notices.filter(
      (n) => n.kind === "annotated" && n.level === "warning",
    ),
  ).toEqual([lockWarning(`eval lock "${NAME}" ${why}`)]);
});

it.each([
  ["outside `testbud eval`", undefined],
  ["on a Node that cannot track", cannotRecord("untracked", "an old Node")],
])("an update %s never overwrites a tracked lock", async (_where, later) => {
  const at = lockAt();
  await withLockTracking(tracking(), () => at.run("update"));
  const again = () => at.run("update", { inputs: { prompt: "changed" } });
  await expect(
    later === undefined ? again() : withLockTracking(later, again),
  ).rejects.toThrow("testbud eval --update");
  // Guards: the downgrade is refused before a paid run, and the tracked lock stays.
  expect(at.seen.runs).toBe(1);
  expect(readLock(at.dir, NAME)?.tracked).toEqual(TRACKED);
});

/** The committed lock as a testbud of an earlier lock version left it. */
function ageLock(dir: string): string {
  const path = lockPath(dir, NAME);
  const text = readFileSync(path, "utf-8").replace(
    `"version": ${String(LOCK_VERSION)}`,
    `"version": ${String(LOCK_VERSION - 1)}`,
  );
  writeFileSync(path, text);
  return text;
}

it("a lock of an earlier version fails --check with the fix, and --update replaces it", async () => {
  const at = lockAt();
  await withLockTracking(tracking(), () => at.run("update"));
  ageLock(at.dir);
  // Guards (P0): an old lock is never replayed, though its hashes still match.
  await expect(
    withLockTracking(tracking(), () => at.run("check")),
  ).rejects.toThrow(/older testbud.*testbud eval --update/);
  expect(at.seen.runs).toBe(1);
  await withLockTracking(tracking(), () => at.run("update"));
  expect(readLock(at.dir, NAME)?.version).toBe(LOCK_VERSION);
  expect(at.seen.notices.map((n) => n.text).join("\n")).toMatch(
    /replacing a lock an older testbud recorded/,
  );
});

it("an untracked update never overwrites a tracked lock of an earlier version", async () => {
  const at = lockAt();
  await withLockTracking(tracking(), () => at.run("update"));
  const old = ageLock(at.dir);
  await expect(at.run("update")).rejects.toThrow("tracks the eval's code");
  // Guards: the version bump opens no way to lose the tracking, or to pay for it.
  expect(at.seen.runs).toBe(1);
  expect(readFileSync(lockPath(at.dir, NAME), "utf-8")).toBe(old);
});

it("a tracked lock replays while nothing moved, and is stale on what did", async () => {
  const at = lockAt();
  await withLockTracking(tracking(), () => at.run("update"));
  const moved = tracking({ drift: () => ["read data.json: changed"] });
  await expect(withLockTracking(moved, () => at.run("check"))).rejects.toThrow(
    /STALE[\s\S]*read data\.json: changed/,
  );
  await expect(
    withLockTracking(tracking(), () => at.run("check")),
  ).resolves.toEqual(REPORT);
  // Guards: a tracked lock nothing here can check is stale, never replayed.
  await expect(at.run("check")).rejects.toThrow("STALE");
  // Guards: no verdict of a check runs the measurement.
  expect(at.seen.runs).toBe(1);
});

it("an eval with no name is refused by a check, and runs unlocked under an update", async () => {
  const at = lockAt();
  // Guards: CI never calls a model for an eval that has no lock to replay.
  await expect(at.run("check", { name: undefined })).rejects.toThrow(
    "an unnamed eval cannot run in CI",
  );
  await expect(
    at.run("check", { name: undefined, unnamed: "name it: lockName" }),
  ).rejects.toThrow("name it: lockName");
  expect(at.seen.runs).toBe(0);
  await expect(at.run("update", { name: undefined })).resolves.toEqual(REPORT);
  // Guards: the skipped lock is said out loud, and no file is written.
  expect(at.seen.notices).toEqual([
    expect.objectContaining({ kind: "annotated", level: "warning" }),
  ]);
  expect(readdirSync(at.dir)).toEqual([]);
});

it("a missing lock's stale line ends with what the caller adds for it", async () => {
  const at = lockAt();
  // Guards: an eval that never had a lock is told how to record its first one.
  await expect(
    at.run("check", { missing: "record its first" }),
  ).rejects.toThrow(/record its first$/);
});

it("a spec value the lock cannot hash is refused before the first run", async () => {
  const at = lockAt();
  const spec = {
    field: v.data(),
    value: { a: Symbol("x") },
    io: DISK_SPEC_IO,
  };
  await expect(at.run("update", { spec })).rejects.toThrow(
    SpecValueRefusalError,
  );
  // Guards: a value that would hash the same whatever it holds never keys a lock.
  expect(at.seen.runs).toBe(0);
});

it("an update whose runs two models served writes no lock and says why", async () => {
  const at = lockAt();
  const why = "runs served by acme-1 and acme-2";
  await expect(
    at.run("update", { served: () => ({ kind: "mixed", why }) }),
  ).resolves.toEqual(REPORT);
  // Guards (P0): numbers averaged over two models are never committed.
  expect(readLock(at.dir, NAME)).toBeNull();
  expect(JSON.stringify(at.seen.notices)).toContain(why);
});
