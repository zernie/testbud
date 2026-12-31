/** The downloads, from a repository on this disk instead of GitHub. */
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, expect, it } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../core/test-utils.js";
import { gitEnv } from "../host/git-env.io.js";
import {
  downloadAll,
  tooFew,
  type Download,
} from "./real-repos-download.test-support.js";

const tmp = makeTmpDir("real-repos-download");
afterAll(() => {
  cleanupTmpDir(tmp);
});

const origin = join(tmp, "origin", "a", "b");
const into = join(tmp, "into");
const route = { into, from: pathToFileURL(join(tmp, "origin")).href };
const git = (...args: readonly string[]): string =>
  execFileSync("git", args, { cwd: origin, env: gitEnv(), encoding: "utf-8" });

const FILES = {
  "AGENTS.md": "Read me.\n",
  ".gitattributes": "/AGENTS.md export-ignore\n",
  "big.bin": "x".repeat(1024 * 1024),
};
let commit = "";
beforeAll(() => {
  mkdirSync(origin, { recursive: true });
  for (const [name, text] of Object.entries(FILES))
    writeFileSync(join(origin, name), text);
  git("init", "--quiet");
  git("config", "uploadpack.allowFilter", "true");
  git("add", ".");
  const who = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  git(...who, "commit", "--quiet", "-m", "one");
  commit = git("rev-parse", "HEAD").trim();
});

it("lays out the commit, export-ignored files too, with the big ones empty", async () => {
  mkdirSync(join(into, "gone__repo@0"), { recursive: true });
  const [here] = await downloadAll([{ repo: "a/b", commit }], route);
  expect(here).toMatchObject({ kind: "here" });
  const dir = join(into, `a__b@${commit}`);
  // Guards: an agent file GitHub's own tarball leaves out.
  expect(readFileSync(join(dir, "AGENTS.md"), "utf-8")).toBe("Read me.\n");
  expect(statSync(join(dir, "big.bin")).size).toBe(0);
  // Guards: a cache that keeps what the list no longer names.
  expect(readdirSync(into)).toEqual([`a__b@${commit}`]);
});

it("names what it could not fetch, and leaves nothing half done", async () => {
  const lost = { repo: "a/none", commit };
  const got = await downloadAll([{ repo: "a/b", commit }, lost], route);
  expect(got).toMatchObject([{ kind: "here" }, { ...lost, kind: "not-run" }]);
  expect(readdirSync(into)).toEqual([`a__b@${commit}`]);
});

it("is too few past a quarter missing", () => {
  const here: Download = { repo: "a/b", commit, kind: "here", dir: "d" };
  const lost: Download = { repo: "a/b", commit, kind: "not-run", why: "w" };
  expect(tooFew([here, here, here, lost])).toEqual([]);
  expect(tooFew([here, here, lost])).toHaveLength(1);
});
