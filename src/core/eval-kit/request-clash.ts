/**
 * Two fields of one request that cannot stand together. Each rule names both
 * fields and what to keep; the first that applies refuses the request, before
 * any run (`RunRequestSchema`).
 *
 * Pure.
 */
import { workspaceClash } from "./run-workspace.js";

/** What the rules read of a request, before it is decoded as one. */
interface Clashing {
  readonly extensions?: readonly unknown[];
  readonly stubSkillBodies?: boolean;
  readonly project?: unknown;
  readonly experimental_workspace?: unknown;
}

type Clash = (r: Clashing) => string | undefined;

const stubsNothing: Clash = (r) =>
  r.stubSkillBodies === true && (r.extensions ?? []).length === 0
    ? "stubSkillBodies is set, but the request installs no skills to stub: add extensions, or drop stubSkillBodies"
    : undefined;

const CLASHES: readonly Clash[] = [workspaceClash, stubsNothing];

/** Why two fields of a request cannot stand together, or undefined. */
export const requestClash: Clash = (r) =>
  CLASHES.map((clash) => clash(r)).find((why) => why !== undefined);
