/**
 * A compiled hook names the tools a Codex hook event carries, not the ones the
 * model calls: the shell is `shell` to the model and `Bash` to a hook.
 */
import { expect, it } from "vitest";

import {
  compileHookProgram,
  experimental_defineReact,
  nothing,
  tools,
} from "../../core/hook-program.js";
import { codexDialect } from "./dialect.js";
import { codexHookProtocol } from "./hook-protocol.js";

const matcherOf = (tool: string) =>
  compileHookProgram(
    `import { experimental_defineReact, tools, nothing } from "testbud/hook";`,
    experimental_defineReact({
      on: "PostToolUse",
      match: tools(tool),
      react: () => nothing(),
    }),
    { dialect: codexDialect, hookProtocol: codexHookProtocol },
  ).hooks["PostToolUse"]?.[0]?.matcher;

it("`Bash` compiles", () => {
  expect(matcherOf("Bash")).toBe("^(Bash)$");
});

// Guards: a hook that is wired and never runs. `Edit` selects a patch in a
// hand-written matcher, and the event still says `apply_patch`.
it.each(["shell", "Edit"])("`%s` is refused, with what a hook sees", (dead) => {
  expect(() => matcherOf(dead)).toThrow(/would never run.*Bash/);
});
