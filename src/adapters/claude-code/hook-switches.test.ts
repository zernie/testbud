/**
 * Which hooks a project's files switch off on Claude Code, held to real runs of
 * 2.1.187, and whose hooks they are: a plugin's are not its developer's to stop.
 */
import { expect, it } from "vitest";

import {
  BOTH,
  bothOn,
  describeHookSwitches,
  hookNamed,
  hooksIn,
} from "../../testing/hook-switch-runs.test-support.js";
import { claudeCodeLayout } from "./layout.js";

const hooks = bothOn("UserPromptSubmit");
const settings = (more: object) => ({
  ".claude/settings.json": JSON.stringify({ ...more, hooks }),
});

describeHookSwitches("Claude Code 2.1.187", claudeCodeLayout, [
  { says: "nothing", files: settings({}), ran: BOTH },
  {
    says: "disableAllHooks",
    files: settings({ disableAllHooks: true }),
    ran: [],
  },
  {
    says: "disableAllHooks: false",
    files: settings({ disableAllHooks: false }),
    ran: BOTH,
  },
]);

it("in a plugin's repository the settings switch off the project's own hooks alone", () => {
  const files = {
    ...settings({ disableAllHooks: true }),
    ".claude-plugin/plugin.json": JSON.stringify({ name: "p" }),
    "hooks/hooks.json": JSON.stringify({
      hooks: { Stop: [{ hooks: [hookNamed("own")] }] },
    }),
  };
  const found = hooksIn(files, claudeCodeLayout);
  // Guards: a plugin's shipped hooks called dead by its developer's settings.
  expect(found.map((h) => [h.names[0], h.switched.kind])).toEqual([
    ["own", "unknown"],
    ["one", "off"],
    ["two", "off"],
  ]);
});

it("a layout that names no switches leaves every hook unknown, never off", () => {
  const silent = { ...claudeCodeLayout, experimental_hookSwitches: undefined };
  const found = hooksIn(settings({ disableAllHooks: true }), silent);
  expect(found.map((h) => h.switched)).toEqual(
    BOTH.map(() => ({ kind: "unknown", why: "not-modelled" })),
  );
});
