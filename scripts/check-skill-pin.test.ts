import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import semver from "semver";
import { describe, expect, it, test } from "vitest";

import { pinsIn, problemWith, shippedPins } from "./check-skill-pin.ts";

const ROOT = resolve(import.meta.dirname, "..");
const pin = (spec: string) => ({ file: "skills/x/SKILL.md", spec });

test("every testbud a shipped skill downloads is one exact version", () => {
  const pins = shippedPins(ROOT);
  // Guards: a marketplace pins the plugin to a commit it reviewed, and
  // `testbud@latest` in a skill runs code nobody reviewed.
  expect(pins.length).toBeGreaterThan(0);
  expect(pins.filter(({ spec }) => semver.valid(spec) !== spec)).toEqual([]);
});

describe("pinsIn", () => {
  it("reads code spans and code blocks", () => {
    const text =
      "Run `npx --yes testbud@1.2.3 audit`:\n\n```sh\nnpx testbud@latest\n```\n";
    expect(pinsIn(text, "a.md")).toEqual([
      { file: "a.md", spec: "1.2.3" },
      { file: "a.md", spec: "latest" },
    ]);
  });

  it("is silent on a plugin command, where the part after @ is a marketplace", () => {
    const text =
      "```sh\n/plugin install testbud@testbud\nnpx testbud@1.2.3\n```\n";
    expect(pinsIn(text, "a.md")).toEqual([{ file: "a.md", spec: "1.2.3" }]);
  });

  it("is silent on the project's own install and on prose", () => {
    expect(
      pinsIn("Use `npx testbud audit`, not testbud@latest.", "a.md"),
    ).toEqual([]);
  });
});

describe("problemWith", () => {
  it.each(["latest", "^83.0.0", "83", "83.8", "", "v83.8.20"])(
    "refuses %j: not one exact version",
    (spec) => {
      expect(problemWith(pin(spec), "83.8.20")).toContain(
        "not one exact version",
      );
    },
  );

  it.each(["83.0.0", "83.8.20", "84.0.0"])(
    "accepts %s against 83.9.0",
    (spec) => {
      expect(problemWith(pin(spec), "83.9.0")).toBeNull();
    },
  );

  it("names the version to write once the pin is a major behind", () => {
    expect(problemWith(pin("83.9.9"), "84.0.0")).toContain("testbud@84.0.0");
  });
});

/** The command the nightly runs, with `newest` as npm's answer. */
const run = (newest: string) =>
  spawnSync(
    process.execPath,
    [join(ROOT, "scripts/check-skill-pin.ts"), "--newest", newest],
    { encoding: "utf-8" },
  );

describe("the nightly's command", () => {
  it("passes against a pinned version and fails a major later", () => {
    const pinned = shippedPins(ROOT)[0]?.spec ?? "";
    expect(run(pinned).status).toBe(0);
    const behind = run(semver.inc(pinned, "major") ?? "");
    expect(behind.status).toBe(1);
    expect(behind.stderr).toContain("skills/audit-harness/SKILL.md");
  });

  it("fails when npm gave no version", () => {
    // Guards: an empty answer from `npm view` passed as "nothing is behind".
    expect(run("").status).not.toBe(0);
  });
});
