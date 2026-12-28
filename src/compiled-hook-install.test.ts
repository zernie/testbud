/**
 * One guard, compiled and wired by `installCompiledHook` for every agent whose
 * hooks are shell commands: the registered ones, and Copilot and Cursor, which
 * are in no registry. The wired entry is read back from the settings file and
 * its line run on the event that agent really sends for a shell call.
 *
 * What the real programs do with a wired entry was measured once per agent
 * (testbud#1552); what testbud writes and answers is held here.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import { installCompiledHook } from "./compiled-hook-install.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { INSTALLED_HOOK_RUNTIME } from "./core/hook-command.js";
import { normalizeHooks } from "./core/hook-normalize.js";
import { settingsTarget } from "./core/layout-lists.js";
import { hookMatcherReach } from "./core/matcher-reach.js";
import { settingsIn } from "./core/settings-edit.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { read } from "./host/disk-reads.io.js";
import { copilotPrototype } from "./testing/copilot-prototype.test-support.js";
import { cursorPrototype } from "./testing/cursor-prototype.test-support.js";

const REPO = resolve(import.meta.dirname, "..");
const HOOK = ".testbud/hooks/guard.hook.mjs";

/** A shell call as the agent's own hook event states it. */
interface ShellEvent {
  readonly hook_event_name: string;
  readonly tool_name: string;
  readonly [field: string]: unknown;
}

const SHARED_SHAPE: ShellEvent = {
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
};

const ROWS: readonly (readonly [HarnessAdapter, ShellEvent])[] = [
  ...ADAPTERS.map((adapter) => [adapter, SHARED_SHAPE] as const),
  // Copilot CLI 1.0.129, captured 2026-12-27.
  [
    copilotPrototype,
    { ...SHARED_SHAPE, timestamp: "2026-12-27T10:39:44.120Z" },
  ],
  // cursor-agent 2026.12.23-045d656, captured 2026-12-27.
  [
    cursorPrototype,
    {
      hook_event_name: "preToolUse",
      tool_name: "Shell",
      model: "fake-model",
      cursor_version: "2026.12.23-045d656",
      transcript_path: null,
    },
  ],
];

const guard = (event: string): string => `
import { experimental_defineHook, deny, allow } from "testbud/hook";
export default experimental_defineHook({
  on: ${JSON.stringify(event)},
  decide: (e) =>
    e.command.runs("git push", { force: true }) ? deny("no force push") : allow(),
});
`;

/** Every hook the agent's settings file wires in `root`. */
function wiredIn(root: string, { layout }: HarnessAdapter) {
  const target = settingsTarget(layout);
  if (target === undefined) throw new Error(`${layout.name}: no settings`);
  return normalizeHooks(
    settingsIn(target, read(resolve(root, target.path)))?.hooks,
  );
}

const writeText = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** The exit code of a wired line, run as the agent runs it. */
function exitOf(line: string, event: object, root: string): number | null {
  const names = ADAPTERS.flatMap((a) => a.layout.projectRootTokens ?? []);
  const roots = names.map((token) => [token.replace(/\W/g, ""), root] as const);
  return spawnSync("sh", ["-c", line], {
    cwd: root,
    input: JSON.stringify(event),
    env: { ...process.env, ...Object.fromEntries(roots) },
  }).status;
}

describe.each(ROWS.map(([adapter, event]) => ({ adapter, event })))(
  "a compiled guard on $adapter.name",
  ({ adapter, event }) => {
    let root = "";
    beforeAll(async () => {
      root = makeTmpDir("compiled-hook-install");
      mkdirSync(join(root, "node_modules"));
      symlinkSync(REPO, join(root, "node_modules/testbud"));
      writeText(join(root, HOOK), guard(event.hook_event_name));
      await installCompiledHook(HOOK, adapter, {
        root,
        registeredProviders: [],
        runtime: INSTALLED_HOOK_RUNTIME,
        read,
        write: writeText,
      });
    });
    afterAll(() => {
      cleanupTmpDir(root);
    });

    it("is wired on the name the agent calls its shell", () => {
      const reach = wiredIn(root, adapter).map(({ event: on, matcher }) => [
        on,
        hookMatcherReach(matcher ?? null, event.tool_name, adapter.dialect),
      ]);
      expect(reach).toEqual([[event.hook_event_name, "selects"]]);
    });

    it.each([
      ["git push --force origin main", 2],
      // Guards: a hook that fails on every call passes the row above too.
      ["echo hi", 0],
    ])("answers `%s` with exit %i", (command, exit) => {
      const [entry] = wiredIn(root, adapter);
      const sent = { ...event, cwd: root, tool_input: { command } };
      expect(exitOf(entry?.command ?? "", sent, root)).toBe(exit);
    });
  },
);
