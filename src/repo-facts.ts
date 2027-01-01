/**
 * What the rules asked once read of the repository (`RepoFacts`): each fact is
 * computed when a rule that is on asks for it, and once.
 */
import { once } from "./core/once.js";
import type { RepoFacts } from "./core/rule.js";
import { loadedAfterLaunch } from "./loaded-after-launch.js";
import type { RepoSource } from "./repo-source.js";

// TODO(#390): gone when the last rule reads its facts here.
const notYet = (): never => {
  throw new Error("this fact has no source yet");
};

/** Every fact of the repository `from` reads, none of them computed yet. */
export const repoFacts = (from: RepoSource): RepoFacts => ({
  loadedAfterLaunch: once(() => loadedAfterLaunch(from)),
  specs: notYet,
  instructionFiles: notYet,
  docs: notYet,
  quotedCalls: notYet,
  unparsedMcpConfigs: notYet,
  untested: notYet,
  alwaysLoaded: notYet,
  linterRules: notYet,
  scripts: notYet,
});
