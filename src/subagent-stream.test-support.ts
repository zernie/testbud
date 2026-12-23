/**
 * A stream-json transcript in which the agent starts one subagent, shaped as
 * the real CLI writes it (verified against its output): the dispatch is a
 * tool call named `Agent` whose input carries `subagent_type`, the
 * subagent's own events carry a top-level `parent_tool_use_id` naming that
 * dispatch, and the subagent's return is the dispatch's top-level
 * `tool_result`. Read by the parser's test (`./harness-test.test.ts`) and by
 * the run port's test of `run.experimental_subagents`
 * (`./eval-kit-live.subagents.test.ts`), so both read one recording.
 */

/** What the subagent returned to the agent that started it. */
export const SUBAGENT_RETURN = "Found one defect.\n```testbud:ok\n{}\n```";

/** One line of the transcript. */
const line = (event: Record<string, unknown>): string => JSON.stringify(event);

/** The events of a run whose agent started the `reviewer` subagent once. */
export const subagentEvents = (): readonly string[] => [
  line({
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          id: "t1",
          name: "Agent",
          input: {
            description: "review",
            prompt: "review app.js",
            subagent_type: "reviewer",
          },
        },
      ],
    },
  }),
  line({
    type: "assistant",
    parent_tool_use_id: "t1",
    message: {
      content: [{ type: "tool_use", id: "s1", name: "Read", input: {} }],
    },
  }),
  line({
    type: "user",
    parent_tool_use_id: "t1",
    message: {
      content: [
        { type: "tool_result", tool_use_id: "s1", content: "file body" },
      ],
    },
  }),
  line({
    type: "assistant",
    parent_tool_use_id: "t1",
    message: {
      content: [{ type: "tool_use", id: "s2", name: "Bash", input: {} }],
    },
  }),
  line({
    type: "user",
    message: {
      content: [
        { type: "tool_result", tool_use_id: "t1", content: SUBAGENT_RETURN },
      ],
    },
  }),
];

/** The whole transcript: the subagent's events and the terminal `result`. */
export const subagentStream = (): string =>
  [
    ...subagentEvents(),
    line({ type: "result", num_turns: 2, result: "done" }),
  ].join("\n");

/** What the CLI answers a background dispatch with, before the subagent works. */
export const LAUNCH_RECEIPT = "Async agent launched successfully.";

/** The events of a run whose agent started the `reviewer` in the background. */
const launchEvents = (): readonly string[] => [
  ...subagentEvents().slice(0, 1),
  line({
    type: "user",
    message: {
      content: [
        { type: "tool_result", tool_use_id: "t1", content: LAUNCH_RECEIPT },
      ],
    },
    tool_use_result: { isAsync: true, status: "async_launched" },
  }),
];

/**
 * The transcript of a run whose agent started the `reviewer` in the
 * background (measured on 2.1.357): the dispatch's result is a launch receipt,
 * and `end` is what the later notification says of the subagent. Undefined:
 * the output holds no notification.
 */
export const backgroundStream = (end: object | undefined): string =>
  [
    ...launchEvents(),
    ...(end === undefined
      ? []
      : [
          line({
            type: "system",
            subtype: "task_notification",
            tool_use_id: "t1",
            ...end,
          }),
        ]),
    line({ type: "result", num_turns: 2, result: "done" }),
  ].join("\n");

/**
 * The transcript of a run whose `reviewer` returned in the foreground:
 * `block` is the dispatch's `tool_result`, and `beside` what its line carries
 * in `tool_use_result`. Undefined: a CLI that writes no such field.
 */
export const foregroundStream = (block: object, beside?: unknown): string =>
  [
    ...subagentEvents().slice(0, 1),
    line({
      type: "user",
      message: {
        content: [{ type: "tool_result", tool_use_id: "t1", ...block }],
      },
      ...(beside === undefined ? {} : { tool_use_result: beside }),
    }),
    line({ type: "result", num_turns: 2, result: "done" }),
  ].join("\n");
