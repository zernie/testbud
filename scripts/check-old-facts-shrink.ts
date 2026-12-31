/**
 * The facts about an agent that say no source yet
 * (`test/agent-facts/grandfathered.json`) may only become fewer, judged against
 * the base branch's copy, as `scripts/check-undecided-shrink.ts` does for its
 * file. `src/agent-facts.test.ts` holds the file to the adapters' own lists.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import * as Schema from "effect/Schema";

import { addedFacts, OldFacts } from "./lib/old-facts.ts";

const FILE = "test/agent-facts/grandfathered.json";
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(OldFacts));
const git = (...args: readonly string[]): string =>
  execFileSync("git", args, { encoding: "utf8" }).trim();

const base = git(
  "merge-base",
  "HEAD",
  `origin/${process.env["GITHUB_BASE_REF"] || "main"}`,
);
if (git("ls-tree", "--name-only", base, FILE) === "") {
  console.log(`⚠ old-facts-shrink: SKIPPED, the base has no ${FILE} yet`);
} else {
  const added = addedFacts(
    decode(git("show", `${base}:${FILE}`)),
    decode(readFileSync(FILE, "utf8")),
  );
  if (added.length > 0) {
    console.error(
      `✗ old-facts-shrink: a new fact needs evidence, not a place on the old list: ${added.join(", ")}. How: docs/contributing/rules.md, model-the-harness-not-the-disk`,
    );
    process.exitCode = 1;
  } else console.log("✓ old-facts-shrink: no fact joined the old list");
}
