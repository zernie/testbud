/** What became of a completed `codex exec --json` item, by its status and exit code. */
import { expect, test } from "vitest";

import { itemOutcome } from "./item-outcome.js";

const ITEMS: readonly (readonly [
  string,
  Readonly<Record<string, unknown>>,
  string,
])[] = [
  ["a command that ran", { status: "completed", exit_code: 0 }, "succeeded"],
  ["a command that exited 1", { status: "failed", exit_code: 1 }, "failed"],
  ["a non-zero exit marked completed", { status: "completed", exit_code: 3 }, "failed"], // prettier-ignore
  ["an exit code alone", { exit_code: 0 }, "succeeded"],
  ["an MCP call that answered", { status: "completed" }, "succeeded"],
  ["an MCP call that errored", { status: "failed" }, "failed"],
  ["a declined command", { status: "declined", exit_code: -1 }, "denied"],
  ["neither", { status: "in_progress" }, "unknown"],
];

test.each(ITEMS)("%s", (_, item, state) => {
  // Guards (P0): a non-zero exit is never a success, and no evidence is never one either.
  expect(itemOutcome(item).state).toBe(state);
});
