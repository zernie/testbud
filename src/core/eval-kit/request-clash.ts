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
  readonly plugin?: unknown;
  readonly skillsDir?: unknown;
  readonly stubSkillBodies?: boolean;
  readonly project?: unknown;
  readonly experimental_workspace?: unknown;
  readonly tools?: unknown;
  readonly allowedTools?: unknown;
}

type Clash = (r: Clashing) => string | undefined;

/**
 * `tools` once meant what `allowedTools` means now. A request that still says
 * only `tools` would run with its tools limited and none of them approved, so
 * it is refused rather than read with the new meaning.
 */
const toolsAlone: Clash = (r) =>
  r.tools !== undefined && r.allowedTools === undefined
    ? "tools is set without allowedTools: tools now says which built-in tools exist in the run, and allowedTools which of them run without asking. To approve tools, as tools did before, rename the field to allowedTools; to limit which tools exist, keep tools and add allowedTools beside it ([] approves none)"
    : undefined;

const twoSkillSources: Clash = (r) =>
  r.plugin !== undefined && r.skillsDir !== undefined
    ? "plugin and skillsDir are both set: a run installs a plugin dir or a loose skills dir; keep one"
    : undefined;

const stubsNothing: Clash = (r) =>
  r.stubSkillBodies === true &&
  r.plugin === undefined &&
  r.skillsDir === undefined
    ? "stubSkillBodies is set, but the request installs no skills to stub: add plugin or skillsDir, or drop stubSkillBodies"
    : undefined;

const CLASHES: readonly Clash[] = [
  workspaceClash,
  toolsAlone,
  twoSkillSources,
  stubsNothing,
];

/** Why two fields of a request cannot stand together, or undefined. */
export const requestClash: Clash = (r) =>
  CLASHES.map((clash) => clash(r)).find((why) => why !== undefined);
