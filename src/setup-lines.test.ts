/** The other setups as a reader sees them: a few by name, and a way in. */
import { mergeAll } from "remeda";
import { describe, expect, it } from "vitest";

import { mapView } from "./core/map-view.js";
import { repoSetups } from "./repo-setups.js";
import { setupLines } from "./setup-lines.js";
import {
  enabling,
  MARKET,
  market,
  owning,
  rules,
  type Files,
} from "./testing/setup-files.test-support.js";

const printed = (files: Files, root = "."): string =>
  setupLines({
    root,
    setups: repoSetups(mapView(files, "/r"), { layouts: [owning.layout] })
      .others,
  }).join("\n");
const [ownRule = ""] = owning.layout.folderInstructionFiles ?? [];
const nested = (...dirs: readonly string[]): Files =>
  mergeAll(dirs.map((d) => rules(`${d}/${ownRule}`)));
const plugins = (...names: readonly string[]): Files => ({
  ...market(MARKET, Object.fromEntries(names.map((n) => [n, `./${n}`]))),
  ...Object.fromEntries(names.map((n) => [`${n}/x.md`, "x"])),
});

describe("the other setups on the screen", () => {
  it("are nothing when there are none", () => {
    expect(printed({})).toBe("");
  });

  it("are a plugin with the file that names it, and the command", () => {
    const said = printed(plugins("kit"), "some dir");
    expect(said).toContain(`kit (listed in ${MARKET})`);
    // Guards: a command that breaks on a folder name with a space.
    expect(said).toContain("npx testbud audit 'some dir/kit'");
  });

  it("are a few by name, then a count", () => {
    const names = ["p1", "p2", "p3", "p4", "p5"];
    const said = printed({ ...plugins(...names), ...nested("n1", "n2") });
    // Guards: a marketplace of a hundred plugins printed whole.
    expect(names.filter((n) => said.includes(`${n} (`))).toHaveLength(3);
    expect(said).toContain("2 more");
    expect(said).toContain("n1 and n2 have");
    expect(said).toContain("audit <folder>");
  });

  it.each([
    { dirs: ["a"], text: "a has agent files of its own" },
    { dirs: ["a", "b", "c", "d"], text: "a, b, c and 1 more have" },
  ])("are the folders on one line: $text", ({ dirs, text }) => {
    expect(printed(nested(...dirs))).toContain(text);
  });

  it("say what a switched-on plugin needs before it loads", () => {
    const files = {
      ...enabling("kit@shelf", "."),
      ...plugins("kit"),
    };
    const said = printed(files);
    expect(said).toContain("switched on in");
    // Guards: a promise that it loads, which only the machine can keep.
    expect(said).toContain("once you trust the folder");
  });
});
