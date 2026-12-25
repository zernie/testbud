/** Which MCP servers a repository declares, in which file, and what was not read. */
import { mergeAll } from "remeda";
import { describe, expect, test } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import { settingsFiles } from "./core/layout-lists.js";
import { mapView } from "./core/map-view.js";
import { declaredMcpServers } from "./mcp-sources.js";
import { scanOne } from "./testing/scan-one.test-support.js";
import { declaring } from "./testing/two-sources.test-support.js";

type Files = Readonly<Record<string, string>>;

/** One server that starts by running `command`. */
const running = (command: string): object => ({ db: { command } });

const FILES = ADAPTERS.flatMap(({ name, layout, dialect }) =>
  layout.mcpFiles.map((file) => ({
    name,
    layout,
    dialect,
    file,
    path: file.path,
  })),
);

describe.each(FILES)("$name: $path", ({ layout, file, path }) => {
  const read = (files: Files) =>
    declaredMcpServers(mapView(files, "/repo"), layout);

  test("is declaring whatever is under its key", () => {
    // Guards: a manifest that names a file of servers read as "no MCP".
    expect(read(declaring(file, { db: {} })).declaring).toEqual([path]);
    expect(read(declaring(file, "./servers.json")).declaring).toEqual([path]);
  });

  test("is not declaring without the key, or when it does not parse", () => {
    expect(read({ [path]: file.codec.render({}) }).declaring).toEqual([]);
    expect(read({ [path]: "{ [" }).declaring).toEqual([]);
  });

  test("broken, is named once", () => {
    // Guards: servers hidden by a file nobody can read are not "undeclared".
    expect(read({ [path]: "{ [" }).unread).toMatchObject([
      { kind: "unparsable", file: path },
    ]);
  });

  test("naming a file of servers", () => {
    // Guards: valid in a manifest, so said to nobody; a defect anywhere else.
    expect(read(declaring(file, "./s.json")).unread.map((u) => u.kind)).toEqual(
      [
        layout.manifests.some((m) => m.path === path)
          ? "not-modelled"
          : "unparsable",
      ],
    );
  });

  test("holding an entry with no command", () => {
    // Guards: `enabled = false` alone in a project's settings changes a server
    // of the user's own settings; elsewhere nothing completes the entry.
    expect(read(declaring(file, { db: { enabled: false } })).servers).toEqual({
      db: settingsFiles(layout).some((f) => f.path === path)
        ? { kind: "override" }
        : { kind: "unstartable", why: "no-command-or-url" },
    });
  });
});

describe.each(ADAPTERS)("$name", ({ layout }) => {
  const read = (files: Files) =>
    declaredMcpServers(mapView(files, "/repo"), layout);

  test("every file is read, and the first one wins a name", () => {
    // Guards: a file dropped from the walk, or the wrong one of two winning.
    layout.mcpFiles.forEach((first, i) => {
      const files: Files = mergeAll(
        layout.mcpFiles.slice(i).map((f) => declaring(f, running(f.path))),
      );
      const got = read(files);
      expect(got.servers).toEqual({
        db: { kind: "stdio", config: { command: first.path } },
      });
      expect(got.declaredIn).toEqual({ db: first.path });
      expect(new Set(got.files)).toEqual(new Set(Object.keys(files)));
    });
  });

  test("the standard's mcp.json wins over the harness's own files", () => {
    // Guards: moving the reader onto the layout's list keeps today's winner.
    const files = {
      ...declaring(layout.mcpFiles[0], running("own")),
      "plugin.json": JSON.stringify({
        $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.json",
        name: "p",
      }),
      "mcp.json": JSON.stringify({ mcpServers: running("standard") }),
    };
    expect(read(files).declaredIn).toEqual({ db: "mcp.json" });
  });

  test("nothing there: no file, no server", () => {
    expect(read({})).toEqual({
      servers: {},
      files: [],
      declaring: [],
      declaredIn: {},
      unread: [],
    });
  });
});

describe.each(FILES)("$name: what a scan says of $path", (at) => {
  const { layout, file, path } = at;
  const scan = (files: Files) => scanOne(mapView(files, "/repo"), at);

  test("broken: one finding, and only a file made for MCP says MCP is there", () => {
    // Guards: a broken file is said once; a broken MCP file is never read as
    // "no MCP", and a broken manifest is never read as a server.
    const got = scan({ [path]: "{ [" });
    expect(got.mcpIssues.map((i) => [i.kind, i.configFile])).toEqual([
      ["config-unread", path],
    ]);
    expect(got.mcp).toBe(!layout.manifests.some((m) => m.path === path));
  });

  test("a manifest naming a file of servers: no finding, and MCP is there", () => {
    const got = scan(declaring(file, "./servers.json"));
    const manifest = layout.manifests.some((m) => m.path === path);
    // Guards: a valid manifest is not called broken.
    expect(got.mcpIssues).toHaveLength(manifest ? 0 : 1);
    expect(got.mcp).toBe(true);
  });
});
