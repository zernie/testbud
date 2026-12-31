/**
 * What an MCP config file says about servers (#742): every case of the union
 * from what reading the file gave, in each format testbud ships a codec for.
 */
import { describe, it } from "vitest";
import assert from "node:assert/strict";

import {
  malformedConfigMessage,
  mcpServersFileOf,
  serversIn,
} from "./mcp-servers-file.js";
import { settingsCodecs } from "./settings-codec.js";

const JSON_FILE = { codec: settingsCodecs.json, key: ["mcpServers"] } as const;
const JSONC_FILE = {
  codec: settingsCodecs.jsonc,
  key: ["mcp", "servers"],
} as const;
const TOML_FILE = { codec: settingsCodecs.toml, key: ["mcp_servers"] } as const;

const text = (t: string) => ({ kind: "text", text: t }) as const;

describe("mcpServersFileOf: a file it cannot read", () => {
  it("reads no file as absent, not as an empty config", () => {
    // Guards: "no file" stays apart from "a file with no servers".
    assert.deepEqual(mcpServersFileOf({ kind: "missing" }, JSON_FILE), {
      kind: "absent",
    });
  });

  it("calls a directory or an unreadable file unparsable, with the reason", () => {
    // Guards: a path that cannot be read is a finding, never "no servers".
    assert.deepEqual(mcpServersFileOf({ kind: "not-a-file" }, JSON_FILE), {
      kind: "unparsable",
      reason: "not a file",
    });
    // Guards: the read error's code reaches the reason.
    assert.deepEqual(
      mcpServersFileOf({ kind: "unreadable", code: "EACCES" }, JSONC_FILE),
      { kind: "unparsable", reason: "could not read (EACCES)" },
    );
  });

  it.each([
    { format: "JSON", text: '{"mcpServers": {},}', file: JSON_FILE },
    { format: "JSONC", text: '{"mcp": {', file: JSONC_FILE },
    { format: "TOML", text: "[mcp_servers", file: TOML_FILE },
    { format: "JSON", text: "[]", file: JSON_FILE },
  ])("calls $format it cannot read unparsable: $text", ({ text: t, file }) => {
    const got = mcpServersFileOf(text(t), file);
    // Guards: a broken file is a finding in every format, on one line.
    assert.ok(got.kind === "unparsable");
    assert.match(got.reason, /^[^\n]+[^:\n]$/);
  });

  it("reads comments and trailing commas where the harness does", () => {
    const commented = '{\n  // a comment\n  "mcp": {"servers": {},},\n}';
    // Guards: a valid JSONC file is never reported as broken (the P0 false finding).
    assert.equal(mcpServersFileOf(text(commented), JSONC_FILE).kind, "servers");
  });

  it.each([
    { text: '{"mcpServers": []}', file: JSON_FILE, names: "mcpServers" },
    {
      text: '{"mcpServers": "./s.json"}',
      file: JSON_FILE,
      names: "mcpServers",
    },
    { text: '{"mcp": 1}', file: JSONC_FILE, names: "mcp" },
    { text: '{"mcp": {"servers": 1}}', file: JSONC_FILE, names: "mcp.servers" },
  ])("tells a wrong shape from text it cannot parse: $text", (c) => {
    // Guards: a manifest naming a file of servers is told apart from a broken
    // one, and the reason names the part of the key that is wrong.
    assert.deepEqual(mcpServersFileOf(text(c.text), c.file), {
      kind: "wrong-shape",
      reason: `"${c.names}" is not an object of servers`,
    });
  });
});

describe("mcpServersFileOf: what a file declares", () => {
  it("accepts a leading byte order mark", () => {
    // Guards: a BOM is a miss toward silence, never a false "does not parse".
    assert.deepEqual(
      mcpServersFileOf(text('﻿{"mcpServers": {"a": {"url": "u"}}}'), JSON_FILE),
      { kind: "servers", servers: { a: { kind: "remote", url: "u" } } },
    );
  });

  it("tells a file with no mcpServers key from one with servers", () => {
    // Guards: other keys pass through; no key means no servers, not unparsable.
    assert.deepEqual(mcpServersFileOf(text('{"other": 1}'), JSON_FILE), {
      kind: "no-servers",
    });
    // Guards: a key deeper than one step is absent when its parent is.
    assert.equal(mcpServersFileOf(text("{}"), JSONC_FILE).kind, "no-servers");
    // Guards: a declared server comes through, parsed.
    assert.deepEqual(
      mcpServersFileOf(
        text('{"mcpServers": {"gh": {"command": "x"}}}'),
        JSON_FILE,
      ),
      {
        kind: "servers",
        servers: { gh: { kind: "stdio", config: { command: "x" } } },
      },
    );
  });
});

describe("mcpServersFileOf: each server entry, parsed once", () => {
  const entry = (json: string) =>
    serversIn(
      mcpServersFileOf(text(`{"mcpServers": {"s": ${json}}}`), JSON_FILE),
    ).s;

  it("reads a command entry as stdio, with only its launch fields", () => {
    // Guards: args, env and cwd reach the config; other keys are dropped.
    assert.deepEqual(
      entry(
        '{"command": "node", "args": ["a"], "env": {"K": "v"}, "cwd": "d", "x": 1}',
      ),
      {
        kind: "stdio",
        config: { command: "node", args: ["a"], env: { K: "v" }, cwd: "d" },
      },
    );
  });

  it("starts an entry that has both a command and a url", () => {
    // Guards: stdio wins, as the live check started such an entry before.
    assert.equal(entry('{"command": "node", "url": "u"}')?.kind, "stdio");
  });

  it("reads a url entry as remote", () => {
    // Guards: a url-only entry is reachable, not unstartable.
    assert.deepEqual(entry('{"url": "https://x"}'), {
      kind: "remote",
      url: "https://x",
    });
  });

  it("names why an entry cannot start", () => {
    // Guards: each cause is its own case, not one boolean.
    assert.deepEqual(
      [
        '"str"',
        "[]",
        '{"args": []}',
        '{"command": ""}',
        '{"command": "n", "args": "a"}',
      ].map((json) => entry(json)),
      [
        { kind: "unstartable", why: "not-an-object" },
        { kind: "unstartable", why: "not-an-object" },
        { kind: "unstartable", why: "no-command-or-url" },
        { kind: "unstartable", why: "no-command-or-url" },
        { kind: "unstartable", why: "bad-launch-field" },
      ],
    );
  });
});

describe("a note among the servers", () => {
  const names = (json: string) =>
    Object.keys(
      serversIn(mcpServersFileOf(text(`{"mcpServers": ${json}}`), JSON_FILE)),
    );

  // Guards: a comment reported as a server that cannot start (#1651).
  it("is no server: a comment, a schema link", () => {
    assert.deepEqual(
      names(
        '{"_comment": "ours", "$schema": "u", "//": "x", "a": {"url": "u"}}',
      ),
      ["a"],
    );
  });

  // Guards: a real entry lost for a name that looks like a note.
  it("is a server when it holds one, and a plain name always is", () => {
    assert.deepEqual(names('{"_a": {"url": "u"}, "b": "npx b"}'), ["_a", "b"]);
  });
});

describe("serversIn", () => {
  it("is empty unless the file declares servers", () => {
    // Guards: only `servers` yields entries.
    assert.deepEqual(
      serversIn({
        kind: "servers",
        servers: { a: { kind: "remote", url: "u" } },
      }),
      { a: { kind: "remote", url: "u" } },
    );
    // Guards: a file that does not parse contributes no servers.
    assert.deepEqual(serversIn({ kind: "unparsable", reason: "r" }), {});
  });
});

describe("malformedConfigMessage", () => {
  it("names the file and the reason", () => {
    const msg = malformedConfigMessage(".mcp.json", "Unexpected token");
    // Guards: the message names the file it is about and why.
    assert.ok(msg.includes(".mcp.json") && msg.includes("Unexpected token"));
  });
});
