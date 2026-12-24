import { describe, it, expect } from "vitest";
import { resolve } from "node:path";
import { CommitParser } from "conventional-commits-parser";
import createPreset from "conventional-changelog-conventionalcommits";
import { generateNotes } from "@semantic-release/release-notes-generator";
import { analyzerOptions, judge, judgeBody } from "./check-pr-title.ts";

const options = analyzerOptions(resolve(import.meta.dirname, ".."));

describe("check-pr-title judge", () => {
  // Guards: the gate reads a header the way the release does, so a breaking
  // marker the gate accepts is one the release turns into a major.
  it("accepts feat! and reports the major it ships", async () => {
    expect(await judge("feat!: drop a public name", options)).toEqual({
      kind: "ok",
      release: "major",
    });
  });

  it("accepts a scoped fix as a patch and a docs title as no release", async () => {
    expect(await judge("fix(audit): count once", options)).toEqual({
      kind: "ok",
      release: "patch",
    });
    expect(await judge("docs: reword", options)).toEqual({
      kind: "ok",
      release: null,
    });
  });

  // Guards: a prose title (the default from a non-CLI flow) is refused, not passed.
  it("refuses a title with no type", async () => {
    const v = await judge("Make the guide compile", options);
    expect(v.kind).toBe("refused");
  });

  it("refuses a type the repo does not accept", async () => {
    const v = await judge("feature: add a thing", options);
    expect(v.kind).toBe("refused");
  });
});

describe("check-pr-title judgeBody", () => {
  const BREAKING = "feat!: lint needs the list";
  const kindOf = async (title: string, body: string) =>
    (await judgeBody(title, body, options)).kind;

  it("accepts a list that ends before the next section", async () => {
    const body =
      "## What\n\nText.\n\nBREAKING CHANGE: `lint` needs the list.\nRun init.\n\nBREAKING CHANGE: schema 8.\n\nCloses #12\n\n## Summary\n- a";
    expect(await kindOf(BREAKING, body)).toBe("ok");
    expect(await kindOf(BREAKING, body.replaceAll("\n", "\r\n"))).toBe("ok");
  });

  it.each([
    // Guards: a major published with its title as the only upgrade note.
    ["there is no list", "## What\n\nText."],
    // Guards: the rest of the description, or the bot's summary, in the changelog.
    ["an entry swallows a section", "BREAKING CHANGE: a.\n\n## Next\n\nText"],
    ["nothing ends the list", "BREAKING CHANGE: a."],
    // Guards: entries the release's parser skips without a word.
    ["entries are dash bullets", "- BREAKING CHANGE: a.\n\nCloses #1"],
    [
      "some entries are dash bullets",
      "- BREAKING CHANGE: a.\n\nBREAKING CHANGE: b.\n\nCloses #1",
    ],
    // Guards: upgrade steps after an issue number missing from the changelog.
    [
      "an entry line names an issue",
      "BREAKING CHANGE: a.\nSee #123 for the steps.\nRun init.\n\nCloses #1",
    ],
    [
      "that entry sits right under a heading or a closing line",
      "## Changes\nBREAKING CHANGE: a.\nCloses #2\nBREAKING CHANGE: b.\nSee #123.\n\nCloses #1",
    ],
    [
      "a second paragraph of the entry names an issue",
      "BREAKING CHANGE: a.\n\nSee #123.\nRun init.\n\nCloses #1",
    ],
    [
      "an entry says it fixes an issue and goes on",
      "BREAKING CHANGE: a.\nThis fixes #3 too.\nRun init.\n\nCloses #1",
    ],
  ])("refuses a breaking title when %s", async (_what, body) => {
    expect(await kindOf(BREAKING, body)).toBe("refused");
  });

  it("accepts a closing line right under the last entry", async () => {
    expect(await kindOf(BREAKING, "BREAKING CHANGE: a.\nb.\nCloses #1")).toBe(
      "ok",
    );
  });

  // Guards: a parser bump that makes the gate read entries unlike the release.
  it("reads entries the way the release's notes generator does", async () => {
    const body =
      "BREAKING CHANGE: first.\nSee #123 here.\nlost\n\nBREAKING CHANGE: second.\nReviewed-by: someone\n\nCloses #1\n\ntail";
    const message = `feat!: x\n\n${body}`;
    const published: string = await generateNotes(options, {
      cwd: process.cwd(),
      commits: [{ hash: "0".repeat(40), message }],
      lastRelease: {},
      nextRelease: { version: "1.0.0", gitTag: "v1.0.0" },
      options: { repositoryUrl: "https://github.com/a/b" },
    });
    const { notes } = new CommitParser((await createPreset()).parser).parse(
      message,
    );
    const read = notes.flatMap((n) => n.text.split("\n")).filter(Boolean);
    const lines = body
      .split("\n")
      .map((l) => l.replace(/^BREAKING CHANGE: /, ""));
    expect(lines.filter((l) => l !== "" && published.includes(l))).toEqual(
      read,
    );
  });

  // Guards: a line quoted from a dependency's notes cutting our own major.
  it("refuses a description that makes a plain title breaking", async () => {
    expect(await kindOf("fix: count once", "* BREAKING CHANGE: x")).toBe(
      "refused",
    );
  });

  it("asks nothing of a title that is not breaking", async () => {
    expect(await kindOf("fix: count once", "Text.")).toBe("ok");
    expect(await kindOf("docs: reword", "")).toBe("ok");
  });
});
