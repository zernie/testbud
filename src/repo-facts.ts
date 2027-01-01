/**
 * What the rules asked once read of the repository (`RepoFacts`): each fact is
 * computed when a rule that is on asks for it, and once.
 */
import { alwaysLoaded } from "./always-loaded-fact.js";
import { computeScriptCoverage } from "./core/coverage.js";
import { once, oncePer } from "./core/once.js";
import type { RepoFacts } from "./core/rule.js";
import type { InstructionFileSpec } from "./core/spec.js";
import { instructionTexts } from "./instruction-texts.js";
import { loadedAfterLaunch } from "./loaded-after-launch.js";
import { unreferencedDocs } from "./markdown-facts.js";
import { declaredMcp, unparsedIn } from "./mcp-declared.js";
import type { RepoSource } from "./repo-source.js";
import { specFacts } from "./spec-files.js";
import { untestedSurfaces } from "./untested-surfaces.js";

/** The share of npm scripts a spec names. */
async function scriptShare(
  { view, excludes }: RepoSource,
  specs: Promise<readonly InstructionFileSpec[]>,
): ReturnType<RepoFacts["scripts"]> {
  const share = computeScriptCoverage(
    view.root,
    undefined,
    [...(await specs)],
    excludes.globIgnore,
  );
  return share.unreadable === undefined
    ? { percent: share.percent }
    : { unreadable: share.unreadable };
}

/** Every fact of the repository `from` reads, none of them computed yet. */
export function repoFacts(from: RepoSource): RepoFacts {
  const specs = once(() => specFacts(from));
  const layouts = from.harnesses.map((h) => h.layout);
  const mcp = once(() => declaredMcp(from.view, layouts));
  return {
    loadedAfterLaunch: once(() => loadedAfterLaunch(from)),
    specs: () => specs().files,
    docs: once(() => unreferencedDocs(from)),
    quotedCalls: once(from.quotedCalls),
    linterRules: from.linterRules,
    scripts: once(() => scriptShare(from, specs().loaded())),
    instructionFiles: once(() => instructionTexts(from, mcp())),
    unparsedMcpConfigs: () => unparsedIn(mcp()),
    untested: oncePer((o) => untestedSurfaces(from, o)),
    alwaysLoaded: (limits) => alwaysLoaded(from.loadedAtStart, limits),
  };
}
