/**
 * The number of undecided answers in `test/real-repos/answers.json` may only go
 * down, judged against the base branch's copy, because the file cannot vouch
 * for itself. `scripts/check-budget-shrink.mjs` does the same for its budget:
 * the base is `GITHUB_BASE_REF` in CI and `origin/main` elsewhere, a base
 * without the file is a loud skip, and a missing base fails.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import * as Schema from "effect/Schema";

const FILE = "test/real-repos/answers.json";
const undecidedIn = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ undecided: Schema.Number })),
);
const git = (...args: readonly string[]): string =>
  execFileSync("git", args, { encoding: "utf8" }).trim();

const base = git(
  "merge-base",
  "HEAD",
  `origin/${process.env["GITHUB_BASE_REF"] || "main"}`,
);
if (git("ls-tree", "--name-only", base, FILE) === "") {
  console.log(`⚠ undecided-shrink: SKIPPED, the base has no ${FILE} yet`);
} else {
  const { undecided: was } = undecidedIn(git("show", `${base}:${FILE}`));
  const { undecided: now } = undecidedIn(readFileSync(FILE, "utf8"));
  if (now > was) {
    console.error(
      `✗ undecided-shrink: ${String(now)} undecided answers in ${FILE}, ${String(was)} at the base: answer the new ones`,
    );
    process.exitCode = 1;
  } else
    console.log(
      `✓ undecided-shrink: ${String(now)} undecided, ${String(was)} at the base`,
    );
}
