/** JSON with comments: reading it, and writing into a file the user already has. */
import { describe, expect, test } from "vitest";

import { jsoncSettingsCodec, renderSettings } from "./settings-codec.js";

const USER_JSONC = `{
  // which model to use
  "model": "o3", // inline note
  /* the servers */
  "mcp": {
    "db": { "command": ["db"] }, // the database
  },
  "plugin": ["a", "b", "c"],
}
`;
const parsed = () => jsoncSettingsCodec.parse(USER_JSONC);

describe("jsoncSettingsCodec", () => {
  test("reads comments and trailing commas", () => {
    expect(parsed()).toEqual({
      model: "o3",
      mcp: { db: { command: ["db"] } },
      plugin: ["a", "b", "c"],
    });
  });

  test.each(["{", "[]", "null", '{ "a": }', ""])("refuses %j", (text) => {
    // Guards: a broken settings file read as an empty one, then overwritten.
    expect(() => jsoncSettingsCodec.parse(text)).toThrow(SyntaxError);
  });

  test("what it renders for a new file, it reads back", () => {
    const text = renderSettings(jsoncSettingsCodec, parsed(), undefined);
    expect(jsoncSettingsCodec.parse(text)).toEqual(parsed());
  });
});

describe("editing a file with comments", () => {
  test("an unchanged value writes the file back byte for byte", () => {
    expect(renderSettings(jsoncSettingsCodec, parsed(), USER_JSONC)).toBe(
      USER_JSONC,
    );
  });

  test("an edit keeps every comment and lands as data", () => {
    const value = {
      ...parsed(),
      mcp: { db: { command: ["db"] }, web: { url: "https://x" } },
      plugin: ["a", "new"],
    };
    const out = renderSettings(jsoncSettingsCodec, value, USER_JSONC);
    // Guards: #1039 for a second format — the user's notes survive the write.
    for (const note of ["// which model", "// inline", "/* the servers */"])
      expect(out).toContain(note);
    expect(out).toContain("// the database");
    expect(jsoncSettingsCodec.parse(out)).toEqual(value);
  });

  test("a removed key goes with its comma, and every comment stays", () => {
    const { mcp, plugin } = parsed();
    const value = { mcp, plugin };
    // Guards: the notes on the NEXT key deleted with this one.
    expect(renderSettings(jsoncSettingsCodec, value, USER_JSONC)).toBe(
      USER_JSONC.replace(`"model": "o3",`, ""),
    );
  });

  test.each([
    ['{\n  "a": 1,\n  "b": 2\n}\n', { a: 1 }, '{\n  "a": 1\n}\n'],
    ['{\n  "a": 1,\n  "b": 2\n}\n', { b: 2 }, '{\n  "b": 2\n}\n'],
    ['{ "a": [1, 2 /* two */] }', { a: [1] }, '{ "a": [1  /* two */] }'],
    ['{ "a": 1 /* one */, "b": 2 }', { b: 2 }, '{  /* one */ "b": 2 }'],
    ['{ "a": 1 }', {}, "{  }"],
  ])("removes from %j", (previous, value, expected) => {
    // Guards: a comma left over, or a file no other JSON reader opens.
    expect(renderSettings(jsoncSettingsCodec, value, previous)).toBe(expected);
  });
});
