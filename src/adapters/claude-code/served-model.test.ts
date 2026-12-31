/**
 * `servedModelOf` (`./served-model.ts`): the served model of a Claude Code
 * run is the distinct ids of its main-agent assistant turns, with the init
 * line's model as what it asked for. A subagent's turns and a turn Claude
 * Code wrote itself are not the run's model. What the real binary prints
 * for these lines is pinned in `./served-model.real-agent.test.ts`.
 */
import { expect, test } from "vitest";

import { servedModelOf } from "./served-model.js";

const init = (model: string) =>
  JSON.stringify({ type: "system", subtype: "init", model });
const turn = (model: string, parent: string | null = null) =>
  JSON.stringify({
    type: "assistant",
    parent_tool_use_id: parent,
    message: { model, content: [] },
  });
const stream = (...lines: string[]) => lines.join("\n");

test("the init line is what was asked; the main turns are what answered", () => {
  const stdout = stream(
    init("sonnet"),
    turn("claude-sonnet-5-5-20261001"),
    turn("claude-sonnet-5-5-20261001"),
    JSON.stringify({ type: "result", result: "ok" }),
  );
  expect(servedModelOf(stdout)).toEqual({
    state: "reported",
    value: {
      asked: { model: "sonnet" },
      answered: [{ model: "claude-sonnet-5-5-20261001" }],
    },
  });
});

test("a subagent's turns on another model are not the run's model", () => {
  const stdout = stream(
    init("claude-opus-5-5"),
    turn("claude-opus-5-5"),
    turn("claude-haiku-5", "toolu_1"),
    turn("claude-opus-5-5"),
  );
  // Guards (P0): a subagent on haiku by design never reads as a substituted main model.
  expect(servedModelOf(stdout)).toMatchObject({
    value: { answered: [{ model: "claude-opus-5-5" }] },
  });
});

test("a turn Claude Code wrote itself is not a model's answer", () => {
  const stdout = stream(init("m"), turn("m"), turn("<synthetic>"));
  // Guards: an error notice Claude Code writes is not a second served model.
  expect(servedModelOf(stdout)).toMatchObject({
    value: { answered: [{ model: "m" }] },
  });
});

test("two main-agent models are both reported, first seen first", () => {
  const stdout = stream(init("m"), turn("m"), turn("other"), turn("m"));
  // Guards (P0): a run answered by two models carries both, so it can be told apart.
  expect(servedModelOf(stdout)).toMatchObject({
    value: { answered: [{ model: "m" }, { model: "other" }] },
  });
});

test("no init line: the answering ids still stand, with nothing asked", () => {
  const served = servedModelOf(stream("not json", turn("m")));
  expect(served).toEqual({
    state: "reported",
    value: { answered: [{ model: "m" }] },
  });
});

test("no main-agent turn names a model: unreported, naming Claude Code", () => {
  const stdout = stream(
    init("m"),
    turn("sub", "toolu_1"),
    "{",
    turn("<synthetic>"),
  );
  // Guards (P0): a run with no answering turn is unreported, never "served what it asked".
  expect(servedModelOf(stdout)).toMatchObject({
    state: "unreported",
    harness: "claude-code",
  });
});
