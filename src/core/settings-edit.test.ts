/**
 * What an edit of a settings file does with the ways reading it can end.
 */
import { describe, expect, test } from "vitest";

import type { ConfigFile } from "./layout-files.js";
import { jsonSettingsCodec } from "./settings-codec.js";
import {
  editSettings,
  settingsIn,
  SettingsFileError,
} from "./settings-edit.js";

const FILE: ConfigFile = {
  path: "conf/settings.json",
  codec: jsonSettingsCodec,
};
const add = (s: Readonly<Record<string, unknown>>) => ({ ...s, added: 1 });

describe("editSettings", () => {
  test("a missing file is a new one", () => {
    const { before, after } = editSettings(FILE, { kind: "missing" }, add);
    expect(before).toEqual({});
    expect(after).toEqual({ added: 1 });
  });

  test("what the file holds is kept", () => {
    const { after } = editSettings(
      FILE,
      { kind: "text", text: '{ "mine": true }' },
      add,
    );
    expect(after).toEqual({ mine: true, added: 1 });
  });

  // Guards: a file that is there but cannot be read, taken for a new one, is written over.
  test.each([
    { kind: "unreadable", code: "EACCES" },
    { kind: "not-a-file" },
  ] as const)("$kind is refused by name, never edited", (previous) => {
    const edit = () => editSettings(FILE, previous, add);
    expect(edit).toThrow(SettingsFileError);
    expect(edit).toThrow(FILE.path);
    expect(() => settingsIn(FILE, previous)).toThrow(SettingsFileError);
  });
});
