/**
 * A `Bash(...)` grant narrowed to a command that only destroys (`rm -rf`,
 * `git reset --hard`) supplies neither of the shell's two legs: it reads no
 * private data and sends none out. The destructive grant is reported by
 * `skill-allowed-tools-irreversible` instead, not as one of the three.
 */
/* eslint-disable local/no-rule-ids -- the module under test is named for the rule it feeds */
import { test } from "vitest";
import assert from "node:assert/strict";

import { lethalTrifectaIssues } from "./lethal-trifecta.js";
// eslint-disable-next-line local/harness-scope -- defaultAdapter is the shape every dialect test starts from; the per-harness cases live in lethal-trifecta.test.ts
import { defaultAdapter } from "../adapter-registry.js";

test("a Bash narrowed to a destroy-only command supplies neither leg", () => {
  const dialect = defaultAdapter.dialect;
  assert.equal(
    lethalTrifectaIssues(["Bash(rm -rf:*)", "WebFetch"], dialect),
    null,
  );
  // Granted git commands run repository hooks and config, so they can read
  // private data: reset keeps the shell's legs.
  assert.notEqual(
    lethalTrifectaIssues(["Bash(git reset --hard:*)", "WebFetch"], dialect),
    null,
  );
  // A force push sends repository data to a remote: it keeps the legs.
  assert.notEqual(
    lethalTrifectaIssues(["Bash(git push --force:*)", "WebFetch"], dialect),
    null,
  );
  // A compound grant with any non-destroy-only leaf keeps the shell's legs.
  assert.notEqual(
    lethalTrifectaIssues(
      ["Bash(git reset --hard && git push --force:*)", "WebFetch"],
      dialect,
    ),
    null,
  );
  // A hidden runner (`env -S` runs its string) keeps the shell's legs too.
  assert.notEqual(
    lethalTrifectaIssues(
      ["Bash(env -S 'sh -c \"cat .env\"' rm -rf:*)", "WebFetch"],
      dialect,
    ),
    null,
  );
  // Open-ended shred can read private bytes through --random-source.
  assert.notEqual(
    lethalTrifectaIssues(["Bash(shred:*)", "WebFetch"], dialect),
    null,
  );
  // A git -c program-valued config callback can run a program that reads.
  assert.notEqual(
    lethalTrifectaIssues(
      [
        "Bash(git -c 'core.fsmonitor=cat .env >&2; :' reset --hard:*)",
        "WebFetch",
      ],
      dialect,
    ),
    null,
  );
  // An exact in-place shred reads nothing: it still supplies neither leg.
  assert.equal(
    lethalTrifectaIssues(["Bash(shred secret.txt)", "WebFetch"], dialect),
    null,
  );
});

test("project scripts and unresolved words keep the shell legs", () => {
  const dialect = defaultAdapter.dialect;
  assert.notEqual(
    lethalTrifectaIssues(["Bash(./scripts/rm:*)", "WebFetch"], dialect),
    null,
  );
  assert.notEqual(
    lethalTrifectaIssues(["Bash(git $OPTS reset --hard)", "WebFetch"], dialect),
    null,
  );
});

test("code-loading env overrides and verbose env wrappers keep the shell legs", () => {
  const dialect = defaultAdapter.dialect;
  assert.notEqual(
    lethalTrifectaIssues(
      ["Bash(LD_PRELOAD=./reader.so /bin/rm -f missing)", "WebFetch"],
      dialect,
    ),
    null,
  );
  assert.notEqual(
    lethalTrifectaIssues(
      ['Bash(env -v TOKEN="$TOKEN" /bin/rm -f missing)', "WebFetch"],
      dialect,
    ),
    null,
  );
  assert.notEqual(
    lethalTrifectaIssues(
      ['Bash(env -viC /tmp TOKEN="$TOKEN" /bin/rm -f missing)', "WebFetch"],
      dialect,
    ),
    null,
  );
  assert.notEqual(
    lethalTrifectaIssues(
      ['Bash(env --debu TOKEN="$TOKEN" /bin/rm -f missing)', "WebFetch"],
      dialect,
    ),
    null,
  );
  assert.notEqual(
    lethalTrifectaIssues(
      ["Bash(env -C ./* rm -f missing)", "WebFetch"],
      dialect,
    ),
    null,
  );
  assert.notEqual(
    lethalTrifectaIssues(
      ["Bash(env -C {a,./z} /bin/rm -f missing)", "WebFetch"],
      dialect,
    ),
    null,
  );
  assert.notEqual(
    lethalTrifectaIssues(
      ['Bash(env SUDO_PROMPT="$TOKEN" sudo --stdin /bin/rm -f missing)', "WebFetch"],
      dialect,
    ),
    null,
  );
});

test("declaration constructs and sudo editor mode keep the shell legs", () => {
  const dialect = defaultAdapter.dialect;
  // `export -p` prints exported state, which the leaf list does not model.
  assert.notEqual(
    lethalTrifectaIssues(
      ["Bash(export -p; rm -f missing)", "WebFetch"],
      dialect,
    ),
    null,
  );
  // `sudo -e` / `--edit` edits the operands instead of running the command.
  assert.notEqual(
    lethalTrifectaIssues(["Bash(sudo -e /bin/rm .env)", "WebFetch"], dialect),
    null,
  );
  assert.notEqual(
    lethalTrifectaIssues(
      ["Bash(sudo --edit /bin/rm .env)", "WebFetch"],
      dialect,
    ),
    null,
  );
  // A plain destroy-only sudo grant still supplies neither leg.
  assert.equal(
    lethalTrifectaIssues(["Bash(sudo rm -rf:*)", "WebFetch"], dialect),
    null,
  );
});

test("assignment-only statements and quoted dynamic operands keep the legs", () => {
  const dialect = defaultAdapter.dialect;
  assert.notEqual(
    lethalTrifectaIssues(
      ["Bash(PATH=./scripts; rm -f missing)", "WebFetch"],
      dialect,
    ),
    null,
  );
  assert.notEqual(
    lethalTrifectaIssues(['Bash(rmdir -v "$TOKEN")', "WebFetch"], dialect),
    null,
  );
});
