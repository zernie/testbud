/**
 * The served half of an eval lock (`./eval-lock-served.ts`), read through
 * `readLock`: `served` is required, a group names one
 * model, and the lines a replay and an `--update` print.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import type { ServedGroup } from "./core/served-tally.js";
import {
  evalInputsHash,
  lockPath,
  readLock,
  LOCK_VERSION,
} from "./eval-lock.js";
import { servedReplayLines, servedUpdateLines } from "./eval-lock-served.js";

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach((d) => {
    rmSync(d, { recursive: true, force: true });
  });
});

const opus = (model: string, unreportedRuns = 0): ServedGroup => ({
  requested: { kind: "passed", model: "opus" },
  runs: 3,
  served: { kind: "reported", model, unreportedRuns },
});

/** Read back a lock holding `extra`. */
function readRaw(extra: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "served-lock-"));
  dirs.push(dir);
  writeFileSync(
    lockPath(dir, "e"),
    JSON.stringify({
      version: LOCK_VERSION,
      name: "e",
      inputsHash: "h",
      specHash: "S",
      model: "m",
      harnessVersionKey: "",
      evalApiVersion: 1,
      builtAt: "2026-01-01T00:00:00Z",
      report: {},
      ...extra,
    }),
  );
  return () => readLock(dir, "e");
}

describe("readLock: the served record", () => {
  test("a lock carries its served record, and must", () => {
    const served = [opus("claude-opus-5")];
    expect(readRaw({ served })()?.served).toEqual(served);
    // Guards (P0): a lock that cannot say which model it measured never replays.
    expect(readRaw({})).toThrow(/malformed `served`/);
  });

  test("a group naming two models, or a request named twice, fails to decode", () => {
    const two = {
      ...opus("x"),
      served: { kind: "reported", model: ["x", "y"], unreportedRuns: 0 },
    };
    // Guards (P0): a mixed record cannot be spelled, even by hand.
    expect(readRaw({ served: [two] })).toThrow(/one model per requested model/);
    expect(readRaw({ served: [opus("x"), opus("y")] })).toThrow(/malformed/);
  });
});

describe("what the served record prints", () => {
  test("a replay shows a served model spelled unlike its request", () => {
    const lines = servedReplayLines("e", {
      served: [
        opus("claude-sonnet-5-5"),
        { ...opus("opus"), requested: { kind: "passed", model: "opus" } },
        {
          requested: { kind: "harness-picks" },
          runs: 1,
          served: { kind: "reported", model: "z", unreportedRuns: 0 },
        },
        {
          requested: { kind: "passed", model: "q" },
          runs: 1,
          served: { kind: "unreported", why: "w" },
        },
      ],
    });
    // Guards (P1): a switch made before the first run is seen beside the request.
    expect(lines).toEqual([
      'eval lock "e": requested "opus" → served claude-sonnet-5-5',
      `eval lock "e": requested the harness's default model → served z`,
    ]);
    expect(servedReplayLines("e", { served: [] })).toEqual([]);
  });
});

describe("what --update prints", () => {
  test("--update prints each request's served model, the reported share, and a move", () => {
    const lines = servedUpdateLines(
      "e",
      [
        opus("claude-sonnet-5-5", 1),
        {
          requested: { kind: "passed", model: "q" },
          runs: 2,
          served: { kind: "unreported", why: "w" },
        },
      ],
      [opus("claude-opus-5")],
    );
    // Guards (P1): never a bare "served X" when some runs named no model, and a moved model is named.
    expect(lines).toEqual([
      'eval lock "e": which model served the runs:',
      '  requested "opus" → served claude-sonnet-5-5 (2 of 3 runs reported)',
      '  requested "q" → served no reported model (w)',
      '  served model moved under "opus": claude-opus-5 → claude-sonnet-5-5',
    ]);
    expect(servedUpdateLines("e", [opus("x")], undefined)).toHaveLength(2);
    expect(servedUpdateLines("e", [opus("x")], [opus("x")])).toHaveLength(2);
  });
});

describe("the served record and the lock's hashes", () => {
  test("which model served the runs cannot be hashed into inputsHash", () => {
    const base = { model: "opus", evalApiVersion: 1, inputs: { a: 1 } };
    // Guards (P0): served is a finding, not an input: passing it does not compile.
    // @ts-expect-error -- `served` is `never` on the hashed inputs.
    const hashed = evalInputsHash({ ...base, served: [opus("o-1")] });
    // Guards: the hash picks its fields by name, so a value slipped past the
    // type changes nothing.
    expect(hashed).toBe(evalInputsHash(base));
  });
});
