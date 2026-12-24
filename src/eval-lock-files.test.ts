/** Where a file's locks live, and which of them no eval claims (`./eval-lock-files.ts`). */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";

import { countLocks, lockPath, storedLocks } from "./eval-lock.js";
import {
  namedLockId,
  orphansOfFile,
  orphansOfGoneFiles,
  targetLockId,
} from "./eval-lock-files.js";

const FILE = "evals/skills.eval.ts";

/** A repository holding a lock of each `[file, stored name]`. */
function repoWith(locks: readonly (readonly [string, string])[]) {
  const cwd = mkdtempSync(join(tmpdir(), "testbud-lock-files-"));
  const dir = join(cwd, "locks");
  locks.forEach(([file, name]) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), JSON.stringify({ name }));
  });
  return { cwd, dir };
}

const nested = (key: string) => {
  const { file, name } = namedLockId(FILE, key);
  return [file, name] as const;
};
const LONE = [lockPath("", FILE), FILE] as const;

const lone = (targets: readonly string[] = [], name = FILE) =>
  ({ kind: "lone", name, targets }) as const;

const targeted = (of: Parameters<typeof targetLockId>[0], target: string) => {
  const { file, name } = targetLockId(of, target);
  return [file, name] as const;
};

test("a target's lock sits beside its eval's, its name before the extension", () => {
  expect(targetLockId(namedLockId(FILE, "tdd"), "alpha")).toEqual({
    name: "evals/skills.eval.ts::tdd::alpha",
    file: "evals/skills.eval.ts/tdd.alpha.lock.json",
  });
  expect(targetLockId({ name: FILE }, "alpha")).toEqual({
    name: "evals/skills.eval.ts::alpha",
    file: "evals-skills-eval-ts.alpha.lock.json",
  });
});

test("a lone eval's target and a named eval never share a lock file", () => {
  // Guards (P0): `x::a` is a target of one file and a key of the other.
  const { file } = targetLockId({ name: FILE }, "a");
  expect(file).not.toBe(namedLockId(FILE, "a").file);
  expect(lockPath("", FILE)).not.toBe(file);
});

test.each([
  ["a target that is gone", { tdd: ["alpha"] }, /tdd\.beta.*no target "beta"/u],
  [
    "an eval with no targets now",
    { tdd: [] },
    /tdd\.alpha.*no target "alpha"/u,
  ],
])("the lock of %s is named", (_what, evals, why) => {
  const tdd = namedLockId(FILE, "tdd");
  const { dir } = repoWith([targeted(tdd, "alpha"), targeted(tdd, "beta")]);
  const now = { kind: "named", evals } as const;
  expect(orphansOfFile(storedLocks(dir), FILE, now).join("\n")).toMatch(why);
});

test("an eval that has targets now leaves its one lock behind, and a target added later none", () => {
  const { dir } = repoWith([
    nested("tdd"),
    targeted(namedLockId(FILE, "tdd"), "alpha"),
  ]);
  const now = { kind: "named", evals: { tdd: ["alpha", "beta"] } } as const;
  expect(orphansOfFile(storedLocks(dir), FILE, now)).toEqual([
    expect.stringMatching(/tdd\.lock\.json.*runs on targets now/u),
  ]);
});

test.each([
  ["its file's path", FILE],
  ["its own name", "my rate"],
])("a lone eval's locks are read back by %s", (_what, name) => {
  const { dir } = repoWith([
    [lockPath("", name), name],
    targeted({ name }, "alpha"),
    targeted({ name }, "gone"),
    targeted({ name: "another" }, "alpha"),
  ]);
  const of = (targets: readonly string[]) =>
    orphansOfFile(storedLocks(dir), FILE, lone(targets, name));
  expect(of(["alpha"])).toHaveLength(2);
  expect(of([])).toHaveLength(2);
  expect(of(["alpha", "gone"])).toEqual([
    expect.stringMatching(/runs on targets now, one lock each/u),
  ]);
});

test("a named eval's lock sits in a folder of its file's path, under its key", () => {
  expect(namedLockId(FILE, "tdd")).toEqual({
    name: "evals/skills.eval.ts::tdd",
    file: "evals/skills.eval.ts/tdd.lock.json",
  });
  // Guards: a file above the working folder never writes a lock outside the lock folder.
  expect(namedLockId("../x.eval.ts", "a").file).toBe(
    "_parent/x.eval.ts/a.lock.json",
  );
});

test("a named eval's lock counts as a committed one", () => {
  expect(countLocks(repoWith([nested("tdd"), LONE]).dir)).toBe(2);
});

test("a lock whose key is gone is named, and the others are not", () => {
  const { dir } = repoWith([nested("tdd"), nested("gone")]);
  const lines = orphansOfFile(storedLocks(dir), FILE, {
    kind: "named",
    evals: { tdd: [] },
  });
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/gone\.lock\.json.*has no eval "gone"; delete it/u);
});

test("a file that changed shape leaves the locks of its old one", () => {
  const { dir } = repoWith([nested("tdd"), LONE]);
  expect(orphansOfFile(storedLocks(dir), FILE, lone())[0]).toMatch(
    /tdd\.lock\.json.*holds one eval, with no key/u,
  );
  expect(
    orphansOfFile(storedLocks(dir), FILE, {
      kind: "named",
      evals: { tdd: [] },
    }),
  ).toEqual([expect.stringMatching(/names its evals now, one lock each/u)]);
});

test("a lock of an eval file that is gone is named; one an eval named itself is not", () => {
  const { cwd, dir } = repoWith([
    nested("tdd"),
    LONE,
    ["my-rate.lock.json", "my rate"],
  ]);
  const at = (file: string) => existsSync(join(cwd, file));
  expect(orphansOfGoneFiles(storedLocks(dir), at)).toHaveLength(2);
  mkdirSync(join(cwd, "evals"));
  writeFileSync(join(cwd, FILE), "");
  expect(orphansOfGoneFiles(storedLocks(dir), at)).toEqual([]);
});
