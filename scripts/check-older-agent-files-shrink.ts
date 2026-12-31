/**
 * The test files that start a real agent without their name saying so
 * (`test/real-agent/grandfathered.json`) may only become fewer, judged against
 * the base branch's copy, as `scripts/check-old-facts-shrink.ts` does for its file.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import * as Schema from "effect/Schema";
import { difference, keys } from "remeda";

const FILE = "test/real-agent/grandfathered.json";
const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const git = (...args: readonly string[]): string =>
  execFileSync("git", args, { encoding: "utf8" }).trim();

const base = git(
  "merge-base",
  "HEAD",
  `origin/${process.env["GITHUB_BASE_REF"] || "main"}`,
);
if (git("ls-tree", "--name-only", base, FILE) === "") {
  console.log(
    `⚠ older-agent-files-shrink: SKIPPED, the base has no ${FILE} yet`,
  );
} else {
  const added = difference(
    keys(decode(readFileSync(FILE, "utf8"))),
    keys(decode(git("show", `${base}:${FILE}`))),
  );
  if (added.length > 0) {
    console.error(
      `✗ older-agent-files-shrink: a test that starts a real agent goes in <name>.real-agent.test.ts, not on the old list: ${added.join(", ")}. How: docs/contributing/real-agent-tests.md`,
    );
    process.exitCode = 1;
  } else console.log("✓ older-agent-files-shrink: no file joined the old list");
}
