/**
 * `installHookCheck` called directly, with real adapters and a scratch directory.
 * (`hook-check.test.ts` covers the same feature through the built CLI; this file
 * is the quick version that also checks the cases the CLI cannot easily reach:
 * several harnesses at once, a harness with no shell hooks, and the warning.)
 *
 * Every body runs on every registered harness: the fixture is written in the
 * harness's own shape and encoding (`hookProtocol.registration`,
 * `layout.settings`), at its own settings path, with the hook line `compile`
 * writes for its project-root tokens.
 */
import { it, test, vi } from "vitest";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import type { HookProtocol } from "./core/hook-protocol.js";
import { makeTmpDir, cleanupTmpDir } from "./core/test-utils.js";
import {
  hookGateRef,
  hookRuntimeRef,
  runProgramCommand,
} from "./core/hook-command.js";
import { ADAPTERS } from "./adapter-registry.js";
// eslint-disable-next-line local/harness-scope -- opencode is the prototype without shell hooks, outside the registry
import { opencodeAdapter } from "./adapters/opencode/adapter.js";
import { commandsIn } from "./hook-check.js";
import { installHookCheck } from "./hook-check-install.js";
import { cursorPrototype } from "./testing/cursor-prototype.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { committedSettings } from "./testing/layout-files.test-support.js";

/** A harness whose hooks are shell commands in a settings file. */
type ShellHookAdapter = HarnessAdapter & {
  readonly hookProtocol: HookProtocol;
};

/** The line `compile` wires for the hook program at `ref`, on this harness. */
function wired(adapter: ShellHookAdapter, ref: string, exit = 2): string {
  const tokens = adapter.layout.projectRootTokens;
  return `${runProgramCommand(hookRuntimeRef(tokens), hookGateRef(ref, tokens))} || exit ${String(exit)}`;
}

/** Write the harness's settings file with one PreToolUse Bash hook running `command`. */
function wire(adapter: ShellHookAdapter, dir: string, command: string): void {
  const file = join(dir, committedSettings(adapter.layout).path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    committedSettings(adapter.layout).codec.render(
      adapter.hookProtocol.registration("PreToolUse", "Bash", command),
    ),
  );
}

/** A scratch project whose harness settings wire one hook. */
function project(adapter: ShellHookAdapter, command: string): string {
  const dir = makeTmpDir("hook-check-install");
  wire(adapter, dir, command);
  return dir;
}

/** Run `fn` with console output captured, so the tests stay quiet. */
function quietly<T>(fn: () => T): { result: T; warnings: string[] } {
  const warnings: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const warn = vi
    .spyOn(console, "warn")
    .mockImplementation((m: unknown) => void warnings.push(String(m)));
  try {
    return { result: fn(), warnings };
  } finally {
    log.mockRestore();
    warn.mockRestore();
  }
}

const settingsOf = (adapter: ShellHookAdapter, dir: string): string =>
  readFileSync(join(dir, committedSettings(adapter.layout).path), "utf-8");

/** The SessionStart commands in the harness's settings, whatever its shape. */
function sessionStartOf(adapter: ShellHookAdapter, dir: string): string[] {
  const settings = committedSettings(adapter.layout).codec.parse(
    settingsOf(adapter, dir),
  );
  const hooks = settings["hooks"];
  return typeof hooks === "object" && hooks !== null
    ? commandsIn(Reflect.get(hooks, "SessionStart"))
    : [];
}

const G_HOOK = ".testbud/hooks/g.hook.mjs";

it("the check goes on the session-start event the harness has, or nowhere", () => {
  const check = (adapter: ShellHookAdapter) => {
    const dir = project(adapter, wired(adapter, G_HOOK));
    try {
      const { warnings } = quietly(() => {
        installHookCheck([adapter], dir);
      });
      const { hooks } = committedSettings(adapter.layout).codec.parse(
        settingsOf(adapter, dir),
      );
      return { events: Object.keys(hooks ?? {}), warnings };
    } finally {
      cleanupTmpDir(dir);
    }
  };
  // Guards: an event Cursor does not know, which switches its whole hooks file off.
  assert.deepEqual(check(cursorPrototype), {
    events: ["PreToolUse", "sessionStart"],
    warnings: [],
  });
  const none = check({
    ...cursorPrototype,
    dialect: { ...cursorPrototype.dialect, hookEvents: ["preToolUse"] },
  });
  assert.deepEqual(none.events, ["PreToolUse"]);
  assert.match(none.warnings.join(), /no session-start event/);
});

sharedSuite("installHookCheck writes the check once", (adapter) => {
  it("writes the script and one SessionStart entry; a second run changes nothing", () => {
    const dir = project(adapter, wired(adapter, G_HOOK));
    try {
      quietly(() => {
        installHookCheck([adapter], dir);
      });
      const script = readFileSync(
        join(dir, ".testbud", "hook-check.sh"),
        "utf-8",
      );
      assert.match(script, /'\.testbud\/hooks\/g\.hook\.mjs'/);
      // Guards: exactly one SessionStart command, whatever the harness's shape.
      const sessionStart = sessionStartOf(adapter, dir);
      assert.equal(sessionStart.length, 1);
      assert.match(
        sessionStart[0] ?? "",
        /^sh .*hook-check\.sh.* \|\| exit 0$/,
      );

      const before = settingsOf(adapter, dir);
      quietly(() => {
        installHookCheck([adapter], dir);
      });
      assert.equal(settingsOf(adapter, dir), before);
      assert.equal(
        readFileSync(join(dir, ".testbud", "hook-check.sh"), "utf-8"),
        script,
      );
    } finally {
      cleanupTmpDir(dir);
    }
  });

  it("a harness whose settings file does not exist yet is left alone", () => {
    const dir = makeTmpDir("hook-check-install");
    try {
      quietly(() => {
        installHookCheck([adapter], dir);
      });
      assert.equal(existsSync(join(dir, ".testbud", "hook-check.sh")), false);
      assert.equal(
        existsSync(join(dir, dirname(committedSettings(adapter.layout).path))),
        false,
      );
    } finally {
      cleanupTmpDir(dir);
    }
  });
});

sharedSuite("installHookCheck leaves out what it cannot cover", (adapter) => {
  it("a harness without shell hooks beside it is skipped, not an error", () => {
    const dir = project(adapter, wired(adapter, G_HOOK));
    try {
      quietly(() => {
        installHookCheck([opencodeAdapter, adapter], dir);
      });
      assert.ok(existsSync(join(dir, ".testbud", "hook-check.sh")));
    } finally {
      cleanupTmpDir(dir);
    }
  });

  it("a path it cannot quote safely is warned about by name and kept out of the script", () => {
    const dir = project(adapter, wired(adapter, "odd:dir/x.hook.mjs", 0));
    try {
      const { warnings } = quietly(() => {
        installHookCheck([adapter], dir);
      });
      assert.equal(warnings.length, 1);
      assert.match(warnings[0] ?? "", /odd:dir\/x\.hook\.mjs/);
      assert.match(warnings[0] ?? "", /NOT covered/);
      // Only the runtime path is left, so the script exists but never names the odd one.
      assert.doesNotMatch(
        readFileSync(join(dir, ".testbud", "hook-check.sh"), "utf-8"),
        /odd:dir/,
      );
    } finally {
      cleanupTmpDir(dir);
    }
  });
});

sharedSuite("installHookCheck writes one settings file", (adapter) => {
  it("the first committed one: a second, and a personal one, stay as they were", () => {
    const { codec } = committedSettings(adapter.layout);
    const others = ["second.settings", "personal.settings"] as const;
    const two: HarnessAdapter = {
      ...adapter,
      layout: {
        ...adapter.layout,
        settings: {
          repo: [committedSettings(adapter.layout), { path: others[0], codec }],
          local: [{ path: others[1], codec }],
        },
      },
    };
    const dir = project(adapter, wired(adapter, G_HOOK));
    const text = codec.render({ model: "m" });
    try {
      for (const other of others) writeFileSync(join(dir, other), text);
      quietly(() => {
        installHookCheck([two], dir);
      });
      assert.equal(sessionStartOf(adapter, dir).length, 1);
      // Guards: a hook testbud wires landing in somebody's personal file.
      for (const other of others)
        assert.equal(readFileSync(join(dir, other), "utf-8"), text, other);
    } finally {
      cleanupTmpDir(dir);
    }
  });

  it("a harness that declares no settings file is skipped", () => {
    const none: HarnessAdapter = {
      ...adapter,
      layout: { ...adapter.layout, settings: undefined },
    };
    const dir = project(adapter, wired(adapter, G_HOOK));
    const before = settingsOf(adapter, dir);
    try {
      quietly(() => {
        installHookCheck([none], dir);
      });
      assert.equal(settingsOf(adapter, dir), before);
    } finally {
      cleanupTmpDir(dir);
    }
  });
});

test("with every registered harness together, every config gets the entry and they share one script", () => {
  const dir = makeTmpDir("hook-check-install");
  // One hook file per harness, each wired only in its own harness's settings.
  const refs = ADAPTERS.map(
    (adapter) => `.testbud/hooks/${adapter.name}.hook.mjs`,
  );
  try {
    ADAPTERS.forEach((adapter, i) => {
      wire(adapter, dir, wired(adapter, refs[i] ?? G_HOOK));
    });
    quietly(() => {
      installHookCheck(ADAPTERS, dir);
    });
    const script = readFileSync(
      join(dir, ".testbud", "hook-check.sh"),
      "utf-8",
    );
    // Guards: every harness's own hook is in the one script, and every
    // harness's settings start it.
    for (const ref of refs) assert.ok(script.includes(`'${ref}'`), ref);
    for (const adapter of ADAPTERS)
      assert.deepEqual(
        sessionStartOf(adapter, dir).map((c) => /hook-check\.sh/.test(c)),
        [true],
        adapter.name,
      );
  } finally {
    cleanupTmpDir(dir);
  }
});
