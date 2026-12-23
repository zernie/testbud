/**
 * What a runner is told of a resolved request: the fields the harness acts on,
 * each present only when the request holds it, so a runner never has to guess
 * what an empty value means. The plan refused what the harness does not take
 * (`./core/eval-kit/field-support.ts`).
 *
 * Pure.
 */
import type { AgentRunArgs } from "./core/eval-driver.js";
import type { PlannedRequest } from "./core/eval-kit/planned-request.js";

/** The runner arguments a request sets itself. */
type RequestArgs = Pick<
  AgentRunArgs,
  | "task"
  | "model"
  | "effort"
  | "availableTools"
  | "allowedTools"
  | "permissionMode"
>;

/** `value` under `key`, or nothing where it is absent. */
const given = <K extends string, V>(
  key: K,
  value: V | undefined,
): { readonly [P in K]?: V } =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a computed key widens to string; the one key is `key`
  value === undefined ? {} : ({ [key]: value } as { readonly [P in K]: V });

/** The runner arguments `request` sets. */
export const requestArgs = (request: PlannedRequest): RequestArgs => ({
  task: request.prompt,
  ...given("model", request.model),
  ...given("effort", request.effort),
  ...given("availableTools", request.tools),
  ...given("allowedTools", request.allowedTools),
  // Told only when its author named one (`ModeOrigin`).
  ...(request.permissionModeBy === undefined
    ? given("permissionMode", request.permissionMode)
    : {}),
});
