/**
 * What a runner is told of a resolved request: the fields the harness acts on,
 * each present only when the request holds it, so a runner never has to guess
 * what an empty value means. The plan refused what the harness does not take
 * (`./core/eval-kit/field-support.ts`).
 *
 * Pure.
 */
import type { AgentRunArgs } from "./core/eval-driver.js";
import type { RunRequest } from "./core/eval-kit/run.js";

/** The runner arguments a request sets itself. */
type RequestArgs = Pick<
  AgentRunArgs,
  "task" | "model" | "effort" | "availableTools" | "allowedTools"
>;

/** `value` under `key`, or nothing where it is absent. */
const given = <K extends string, V>(
  key: K,
  value: V | undefined,
): { readonly [P in K]?: V } =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a computed key widens to string; the one key is `key`
  value === undefined ? {} : ({ [key]: value } as { readonly [P in K]: V });

/** The runner arguments `request` sets. */
export const requestArgs = (request: RunRequest): RequestArgs => ({
  task: request.prompt,
  ...given("model", request.model),
  ...given("effort", request.effort),
  ...given("availableTools", request.tools),
  ...given("allowedTools", request.allowedTools),
});
