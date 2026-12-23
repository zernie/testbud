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
    keys: ["tdd"],
  });
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/gone\.lock\.json.*has no eval "gone"; delete it/u);
});

test("a file that changed shape leaves the locks of its old one", () => {
  const { dir } = repoWith([nested("tdd"), LONE]);
  expect(orphansOfFile(storedLocks(dir), FILE, { kind: "lone" })[0]).toMatch(
    /tdd\.lock\.json.*holds one eval, with no key/u,
  );
  expect(
    orphansOfFile(storedLocks(dir), FILE, { kind: "named", keys: ["tdd"] }),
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
