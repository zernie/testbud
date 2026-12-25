/**
 * `projectFactsOf` and `makeTargetsOf` — what a directory declares, read
 * through the port, without running make or npm.
 */
import { describe, expect, it } from "vitest";

import { listingOfPaths } from "./instruction-imports.js";
import {
  makeTargetsOf,
  projectFactsOf,
  type ProjectReader,
} from "./project-facts.js";

/** A reader over an in-memory file map. */
const readerOf = (files: Readonly<Record<string, string>>): ProjectReader => ({
  list: listingOfPaths(Object.keys(files)),
  read: (path) => files[path],
});

describe("makeTargetsOf", () => {
  it("reads each rule line's targets and leaves recipes and assignments out", () => {
    const make = makeTargetsOf(
      "Makefile",
      [
        "CC := gcc",
        "FLAGS = -o out:x",
        ".PHONY: build test",
        "build test: deps",
        "\techo done: yes",
        "deps:: ; true",
      ].join("\n"),
    );
    // Guards: a recipe or a variable read as a target, or `.PHONY` kept.
    expect(make).toEqual({
      kind: "known",
      makefile: "Makefile",
      targets: ["build", "test", "deps"],
    });
  });

  it.each([
    ["an include", "include common.mk\nbuild:\n"],
    ["a pattern rule", "%.o: %.c\n\tcc $<\n"],
    ["a computed target", "$(BIN): main.o\n"],
  ])("%s makes the target set unknown", (_, text) => {
    // Guards: a target the narrow read cannot see called missing.
    expect(makeTargetsOf("Makefile", text).kind).toBe("unknown");
  });
});

describe("projectFactsOf", () => {
  const facts = projectFactsOf(
    readerOf({
      "package.json": JSON.stringify({
        scripts: { build: "tsc" },
        devDependencies: { vitest: "1", "@scope/tool": "1" },
      }),
      "web/server.js": "",
      "web/Makefile": "dev:\n\tnpm start\n",
      "rust/crate/src/main.rs": "",
      "Cargo.toml": "",
      "dotnet/App/App.csproj": "",
    }),
    ["web", "dotnet/App", "rust/crate"],
  );

  it("reads every asked directory and every directory above it", () => {
    const byName = (a: string, b: string): number => a.localeCompare(b);
    expect(Object.keys(facts).sort(byName)).toEqual(
      ["", "dotnet", "dotnet/App", "rust", "rust/crate", "web"].sort(byName),
    );
  });

  it("names the scripts and the packages a runner may resolve", () => {
    expect(facts[""]?.scripts).toEqual({
      kind: "scripts",
      scripts: { build: "tsc" },
    });
    // Guards: a scoped dependency's bin name (`tool`) not offered.
    expect(facts[""]?.packages).toEqual(
      expect.arrayContaining(["vitest", "@scope/tool", "tool"]),
    );
  });

  it("finds the Makefile, server.js, Cargo.toml and a .NET project where they are", () => {
    expect(facts.web?.make).toEqual({
      kind: "known",
      makefile: "web/Makefile",
      targets: ["dev"],
    });
    expect(facts.web?.hasServerJs).toBe(true);
    expect(facts[""]?.cargoToml).toBe(true);
    expect(facts["dotnet/App"]?.dotnetProject).toBe(true);
    // Guards: a fact of one directory leaking into another.
    expect(facts.dotnet?.dotnetProject).toBe(false);
    expect(facts[""]?.make).toEqual({ kind: "no-makefile" });
  });
});
