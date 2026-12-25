/** Which files `testbud migrate` rewrites in each harness. */
import { describe, expect, test } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { LEGACY_PLUGIN_ID } from "./core/legacy-names.js";
import type { MigrateDisk } from "./core/migrate.js";
import { migrateHarnesses } from "./migrate-settings.js";
import { committedSettings } from "./testing/layout-files.test-support.js";

/** A disk holding `files` under `/r`, which records what is written. */
function recording(files: Readonly<Record<string, string>>): {
  readonly disk: MigrateDisk;
  readonly written: ReadonlyMap<string, string>;
} {
  const written = new Map<string, string>();
  const at = (path: string) => path.replace(/^\/r\//, "");
  return {
    written,
    disk: {
      exists: (path) => at(path) in files,
      read: (path) => files[at(path)] ?? "",
      write: (path, text) => {
        written.set(at(path), text);
      },
      rename: () => undefined,
      list: () => [],
      linkTarget: () => null,
      relink: () => undefined,
      files: () => [],
    },
  };
}

describe.each(ADAPTERS)("$name", (adapter) => {
  const target = committedSettings(adapter.layout);
  const text = target.codec.render({
    enabledPlugins: { [LEGACY_PLUGIN_ID]: true },
  });
  const files = { [target.path]: text, second: text, personal: text };
  const migrated = (settings: HarnessAdapter["layout"]["settings"]) => {
    const { disk, written } = recording(files);
    const layout = { ...adapter.layout, settings };
    const lines = migrateHarnesses({ root: "/r", disk }, [
      { ...adapter, layout },
    ]);
    return { lines, written: [...written.keys()] };
  };

  test("only the first committed settings file is rewritten", () => {
    const { codec } = target;
    // Guards: a personal or a second settings file changed by `migrate`.
    expect(
      migrated({
        repo: [target, { path: "second", codec }],
        local: [{ path: "personal", codec }],
      }).written,
    ).toEqual([target.path]);
  });

  test("a harness with no settings file has nothing to migrate", () => {
    expect(migrated(undefined)).toEqual({ lines: [], written: [] });
  });
});
