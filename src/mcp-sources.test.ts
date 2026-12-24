/** Which MCP servers a repository declares, in which file, and what was not read. */
import { describe, expect, test } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import type { McpFile } from "./core/layout-files.js";
import { mapView } from "./core/map-view.js";
import { declaredMcpServers } from "./mcp-sources.js";

type Files = Readonly<Record<string, string>>;

/** `value` under the servers' key of `file`, in the file's own format. */
const holding = ({ path, codec, key }: McpFile, value: unknown): Files => ({
  [path]: codec.render(
    Object.fromEntries([
      [key[0], key.slice(1).reduceRight((v, k) => ({ [k]: v }), value)],
    ]),
  ),
});

const FILES = ADAPTERS.flatMap(({ name, layout }) =>
  layout.mcpFiles.map((file) => ({ name, layout, file, path: file.path })),
);

describe.each(FILES)("$name: $path", ({ layout, file, path }) => {
  const read = (files: Files) =>
    declaredMcpServers(mapView(files, "/repo"), layout);

  test("is declaring whatever is under its key", () => {
    // Guards: a manifest that names a file of servers read as "no MCP".
    expect(read(holding(file, { db: {} })).declaring).toEqual([path]);
    expect(read(holding(file, "./servers.json")).declaring).toEqual([path]);
  });

  test("is not declaring without the key, or when it does not parse", () => {
    expect(read({ [path]: file.codec.render({}) }).declaring).toEqual([]);
    expect(read({ [path]: "{ [" }).declaring).toEqual([]);
  });
});

describe.each(ADAPTERS)("$name", ({ layout }) => {
  const own = layout.mcpConfigFile;
  const read = (files: Files) =>
    declaredMcpServers(mapView(files, "/repo"), layout);

  test("a server comes with the file that declares it", () => {
    const files = {
      [own]: JSON.stringify({ mcpServers: { db: { command: "db" } } }),
    };
    const got = read(files);
    expect(got.servers).toEqual({
      db: { kind: "stdio", config: { command: "db" } },
    });
    expect(got.declaredIn).toEqual({ db: own });
    expect(got.files).toEqual([own]);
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
