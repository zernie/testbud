/** What may name an eval inside its file (`./eval-key.ts`), and the line each other key gets. */
import { expect, test } from "vitest";

import { keyRefusal, keysRefusal } from "./eval-key.js";

test("a key of letters, digits, _ and - names an eval", () => {
  const keys = ["tdd", "TDD_2", "a-b", "_x", "9", "x".repeat(100)];
  expect(keysRefusal(keys)).toBeUndefined();
});

test.each([
  ["", "empty"],
  ["-x", "a leading dash reads as a flag"],
  ["a b", "a space"],
  ["a.b", "a dot ends a lock file's key"],
  ["a/b", "a path separator"],
  ["a\\b", "a path separator"],
  ["..", "a parent folder"],
  ["a:b", "the separator of file::name"],
  ["тест", "a letter some disks store in two ways"],
  ["x".repeat(101), "too long for a file name"],
])("a key that could not name a lock file is refused: %j (%s)", (key) => {
  // Guards: a key never reaches a path it could leave the lock folder by.
  expect(keyRefusal(key)).toMatch(/cannot name a lock file: use letters/u);
});

test("the key `default` is refused with what to write instead", () => {
  expect(keyRefusal("default")).toBe(
    'the key "default" names no eval: call it by what it measures',
  );
});

test("a target's name follows the same rule, in its own words", () => {
  expect(keysRefusal(["alpha", "beta-5"], "target")).toBeUndefined();
  // Guards: `file::key::target` and `<key>.<target>.lock.json` stay readable back.
  expect(keyRefusal("a.b", "target")).toMatch(
    /^the target name "a\.b" cannot name a lock file/u,
  );
  expect(keyRefusal("default", "target")).toMatch(/names no target/u);
  expect(keysRefusal(["Beta", "beta"], "target")).toMatch(
    /the target names "Beta" and "beta" differ only in case/u,
  );
});

test("two keys one disk would keep as one file are refused", () => {
  // Guards (P0): on a case-insensitive disk one eval's lock would overwrite the other's.
  expect(keysRefusal(["a", "Fires", "fires"])).toMatch(
    /"Fires" and "fires" differ only in case/u,
  );
});
