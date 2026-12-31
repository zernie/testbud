import assert from "node:assert/strict";
import { test } from "vitest";
import { codexInstall } from "./install.js";

const source = { repository: "o/r", tag: "v1.2.3", folders: ["skills"] };
const commands = (tag: string | null): readonly string[] =>
  codexInstall.installPlugin?.({ ...source, tag }).commands ?? [];

test("only Codex itself runs, and it takes the plugin at the release's tag", () => {
  // Guards: `init` runs this without asking. It ran another author's installer
  // and took the skills from the newest commit, not from this release.
  assert.equal(commands("v1.2.3").length, 2);
  for (const c of commands("v1.2.3")) {
    assert.ok(c.startsWith("codex plugin "), c);
    assert.doesNotMatch(c, /npx|npm/);
  }
  assert.match(
    commands("v1.2.3")[0],
    / add o\/r --ref v1\.2\.3 --sparse skills /,
  );
});

test("a build with no release names the repository alone", () => {
  // Guards: a checkout's placeholder version is a tag that does not exist.
  assert.match(commands(null)[0], / add o\/r --sparse skills /);
});
