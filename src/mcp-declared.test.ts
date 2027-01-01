/** A server any harness declares is declared; a file nobody can read says so. */
import { describe, expect, it } from "vitest";

import { mapView } from "./core/map-view.js";
import type { PluginLayout } from "./core/layout.js";
import { settingsCodecs } from "./core/settings-codec.js";
import { declaredMcp, unparsedIn } from "./mcp-declared.js";
import { THREE } from "./third-harness.test-support.js";

/** The three layouts, each with an MCP file of its own. */
const LAYOUTS: readonly PluginLayout[] = THREE.map(({ layout, name }) => ({
  ...layout,
  mcpFiles: [
    {
      path: `${name}.mcp.json`,
      codec: settingsCodecs.json,
      key: ["mcpServers"],
    },
  ],
}));
const fileOf = (l: PluginLayout): string => l.mcpFiles[0].path;

const servers = (...names: readonly string[]): string =>
  JSON.stringify({
    mcpServers: Object.fromEntries(names.map((n) => [n, { command: "x" }])),
  });

describe("declaredMcp", () => {
  it("holds the servers of every harness's file", () => {
    const files = Object.fromEntries(
      LAYOUTS.map((l, i) => [fileOf(l), servers(`s${String(i)}`)]),
    );
    expect(declaredMcp(mapView(files, "/r"), LAYOUTS)).toEqual({
      kind: "declared",
      servers: new Set(["s0", "s1", "s2"]),
      files: LAYOUTS.map(fileOf),
    });
  });

  it.each(LAYOUTS.map((l) => ({ file: fileOf(l) })))(
    "a broken $file is named, whatever the rest declare",
    ({ file }) => {
      const files = {
        ...Object.fromEntries(LAYOUTS.map((l) => [fileOf(l), servers("s")])),
        [file]: "{",
      };
      expect(declaredMcp(mapView(files, "/r"), LAYOUTS)).toEqual({
        kind: "malformed",
        files: [file],
      });
    },
  );

  it("a manifest that names its servers elsewhere leaves them unknown", () => {
    const [layout] = LAYOUTS;
    const [file] = layout.mcpFiles;
    const files = { [file.path]: JSON.stringify({ mcpServers: "./s.json" }) };
    // Guards: a mark of a server that file may hold is not called undeclared.
    expect(
      declaredMcp(mapView(files, "/r"), [{ ...layout, manifests: [file] }]),
    ).toEqual({ kind: "unjudged" });
  });

  it("no file at all declares nothing", () => {
    expect(declaredMcp(mapView({}, "/r"), LAYOUTS)).toEqual({
      kind: "declared",
      servers: new Set(),
      files: [],
    });
  });
});

describe("unparsedIn", () => {
  it("names the files that do not parse, and none where all do", () => {
    const files = ["a.json"];
    expect(unparsedIn({ kind: "malformed", files })).toEqual(files);
    expect(unparsedIn({ kind: "declared", servers: new Set(), files })).toEqual(
      [],
    );
  });
});
