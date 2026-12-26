/** The one list of setups: which folders are on it, and each of them once. */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { mapView } from "./core/map-view.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { excludeSet } from "./exclude.js";
import { diskView } from "./host/disk-view.io.js";
import { repoSetups } from "./repo-setups.js";
import { projectFolder } from "./testing/layout-files.test-support.js";
import {
  MARKET,
  market,
  OWN,
  owning,
  rules,
  SETTINGS,
  SHARED,
  sharing,
  skills,
  type Files,
} from "./testing/setup-files.test-support.js";

const layouts = [owning.layout, sharing.layout];
const setups = (files: Files, exclude: readonly string[] = []) =>
  repoSetups(mapView(files, "/r"), {
    layouts,
    excludes: excludeSet("/r", exclude),
  });
const others = (files: Files, exclude?: readonly string[]) =>
  setups(files, exclude).others.map((o) => o.dir);
const STYLES = projectFolder(owning.layout, "output-style");
const hookFile = (sharing.layout.hookFiles ?? [])
  .flatMap((h) => (h.kind === "file" ? [h.path] : []))
  .join("");
const [ownRule = ""] = owning.layout.folderInstructionFiles ?? [];
const [sharedRule = ""] = sharing.layout.folderInstructionFiles ?? [];

describe("a folder with agent files of its own", () => {
  it.each([
    { what: "an instruction file", files: rules(`a/b/${ownRule}`) },
    { what: "skills", files: skills(`a/b/${OWN}`, ["cut"]) },
    { what: "settings", files: { [`a/b/${SETTINGS}`]: "{}" } },
    { what: "hooks", files: { [`a/b/${hookFile}`]: "{}" } },
    { what: "an output style", files: { [`a/b/${STYLES}/calm.md`]: "x" } },
  ])("is one by $what", ({ files }) => {
    // Guards: a folder an agent reads left off the list, by the kind of file.
    expect(others(files)).toEqual(["a/b"]);
  });

  it.each(owning.layout.folderInstructionFiles ?? [])(
    "is the folder %s is for, never a folder inside its path",
    (file) => {
      const files = { ...rules(file), ...rules(`a/b/${file}`) };
      // Guards: the root's own file, or a folder's, listed as one more setup.
      expect(others(files)).toEqual(["a/b"]);
    },
  );

  it("has every harness that reads it", () => {
    const files = { ...rules(`a/${ownRule}`), ...rules(`a/${sharedRule}`) };
    expect(setups(files).others).toEqual([
      {
        dir: "a",
        origins: [{ kind: "nested" }],
        harnesses: [owning.name, sharing.name],
      },
    ]);
  });

  it.each([
    { what: "the root's own files", files: rules(ownRule) },
    { what: "a skill's folder", files: skills(OWN, ["cut"]) },
    { what: "installed packages", files: rules(`a/node_modules/x/${ownRule}`) },
    { what: "a plain folder of prompts", files: { "a/prompts/b.md": "x" } },
    { what: "an empty skills folder", files: { [`a/${SHARED}/x.txt`]: "x" } },
  ])("is not $what", ({ files }) => {
    // Guards: a list full of folders that are nobody's setup.
    expect(others(files)).toEqual([]);
  });

  it.each(["a", `a/${ownRule}`])(
    "is left out when the repository excludes %s",
    (excluded) => {
      const files = { ...rules(`a/${ownRule}`), ...rules(`b/${ownRule}`) };
      expect(others(files, [excluded])).toEqual(["b"]);
    },
  );
});

it("a folder is a setup by a file of a folder of hooks", () => {
  const folder = {
    kind: "folder",
    dir: ".acme/hooks",
    suffix: ".json",
    scope: "project",
  } as const;
  const { others: found } = repoSetups(
    mapView({ "a/.acme/hooks/x.json": "{}", "b/.acme/hooks/x.md": "x" }, "/r"),
    { layouts: [{ ...owning.layout, hookFiles: [folder] }] },
  );
  expect(found.map((o) => o.dir)).toEqual(["a"]);
});

it("a root its own marketplace lists is the project, not another setup", () => {
  const { project, others: rest } = setups(market(MARKET, { p: "./" }));
  // Guards: the audited folder named as something else beside itself.
  expect(project.origins).toEqual([{ kind: "listed", by: MARKET }]);
  expect(rest).toEqual([]);
});

describe("on a disk with links", () => {
  let dir = "";
  beforeEach(() => {
    dir = makeTmpDir("repo-setups");
  });
  afterEach(() => {
    cleanupTmpDir(dir);
  });

  it("a plugin whose folder leads out of the repository is not read", () => {
    const repo = join(dir, "repo");
    mkdirSync(join(dir, "elsewhere"));
    mkdirSync(join(repo, MARKET, ".."), { recursive: true });
    symlinkSync("../elsewhere", join(repo, "out"));
    writeFileSync(
      join(repo, MARKET),
      market(MARKET, { p: "./out" })[MARKET] ?? "",
    );
    const { others: found, unresolved } = repoSetups(diskView(repo), {
      layouts,
    });
    // Guards: files outside the repository audited as part of it.
    expect(found).toEqual([]);
    expect(unresolved.map((u) => u.why)).toEqual(["outside-repository"]);
  });
});
