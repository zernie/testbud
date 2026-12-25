/** Test support: a fixture whose `testbud` resolves to this repository's build. */
import { mkdirSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";

/** Link this repository as `<dir>/node_modules/testbud`. */
export function linkTestbud(dir: string): void {
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(
    resolve(import.meta.dirname, "..", ".."),
    join(dir, "node_modules", "testbud"),
    "dir",
  );
}
