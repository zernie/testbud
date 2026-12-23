/**
 * Type-level constraint: a tool call says what became of it with `outcome`, and
 * the old `isError` is gone, so no reader keeps reading the ambiguous flag.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import type {
  CallOutcome,
  SkillFire,
  ToolCall,
} from "../../dist/entries/index.js";

export const readsOldFlag = (call: ToolCall, fire: SkillFire): unknown => [
  // @ts-expect-error -- `outcome` replaced `isError`.
  call.isError,
  // @ts-expect-error -- `outcome` replaced `isError`.
  fire.isError,
];

export const oldTrace: ToolCall = {
  name: "Bash",
  input: {},
  resultText: "",
  // @ts-expect-error -- a hand-built trace cannot send the old flag.
  isError: true,
};

// @ts-expect-error -- an unknown outcome names what is missing.
export const noReason: CallOutcome = { state: "unknown" };

// Guards: a reader that forgets a state does not compile (TS2366).
// @ts-expect-error -- `denied` and the ~future arm leave a path with no return.
export function forgetsDenied(o: CallOutcome): string {
  switch (o.state) {
    case "succeeded":
    case "failed":
      return o.state;
    case "unknown":
      return o.why;
  }
}

// Guards: every state named, and still no `default`: a later state would fall through.
// @ts-expect-error -- the ~future arm leaves a path with no return.
export function closed(o: CallOutcome): string {
  switch (o.state) {
    case "succeeded":
    case "failed":
    case "denied":
      return o.state;
    case "unknown":
      return o.why;
  }
}
