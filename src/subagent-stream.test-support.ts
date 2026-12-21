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
