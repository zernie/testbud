/**
 * The skills, subagents, hooks and output styles of each plugin with no test or
 * eval (`RepoFacts.untested`).
 */
import { testDiscoveryOptions } from "./core/config-schema.js";
import { nonEmpty, type NonEmpty } from "./core/harness-evidence.js";
import type { Remark } from "./core/finding.js";
import type { TestDiscovery, UntestedSurfaces } from "./core/repo-facts.js";
import type { RuleSpec } from "./core/rule.js";
import {
  copiesNote,
  coveragePerFile,
  pathsToFile,
} from "./coverage-per-file.js";
import { ANOTHER_WAY, coverageRemarks } from "./coverage-remarks.js";
import { harnessesLoading } from "./harness-of-path.js";
import type { PluginSource, RepoSource, SurfacesAsked } from "./repo-source.js";
import { realFilesOf } from "./same-file.js";
import {
  findUntestedSurfaces,
  suggestedTestPath,
  type Surface,
} from "./test-coverage.js";

type From = Pick<RepoSource, "view" | "harnesses" | "excludes" | "surfaces">;

/** The harnesses that load a file by any of `paths`; all of them where none has a place for it. */
function loading(
  { harnesses }: From,
  paths: readonly string[],
): NonEmpty<string> {
  const names = new Set(
    paths.flatMap((p) => harnessesLoading(p, harnesses).map((h) => h.name)),
  );
  const [first, ...rest] = harnesses;
  return (
    nonEmpty(harnesses.map((h) => h.name).filter((n) => names.has(n))) ?? [
      first.name,
      ...rest.map((h) => h.name),
    ]
  );
}

/** One plugin's surfaces, each file counted once however many paths lead to it. */
function read(from: From, plugin: PluginSource, o: TestDiscovery) {
  const { view, excludes, surfaces } = from;
  const found = findUntestedSurfaces(view, {
    ...surfaces,
    include: o.include,
    testExtension: o.testExtension,
    basePath: plugin.root,
    root: view.root,
    ...plugin.layouts,
    excludes,
    canRunTypeScript: plugin.canRunTypeScript(),
    notLoaded: plugin.notLoaded(),
  });
  const files = realFilesOf(
    view,
    from.harnesses.map((h) => h.layout),
  );
  return {
    report: coveragePerFile(files, found),
    pathsTo: pathsToFile(files, found),
    copies: (untested: readonly Surface[]) => copiesNote(files, untested),
  };
}

/** What one plugin leaves untested, and what is said beside it. */
function inPlugin(
  from: From,
  plugin: PluginSource,
  o: TestDiscovery,
): UntestedSurfaces {
  const { report, pathsTo, copies } = read(from, plugin, o);
  const copied = copies(report.untested).map(
    (message): Remark => ({ kind: "info", message, beside: "findings" }),
  );
  return {
    untested: report.untested.map((s) => ({
      path: s.path,
      surface: s.kind,
      suggestedTest: suggestedTestPath(s, report.testExt),
      harnesses: loading(from, pathsTo(s)),
    })),
    notes: [...coverageRemarks(report), ...copied].map((note) => ({
      ...note,
      message: plugin.label(note.message),
    })),
  };
}

/** The kinds of surface `rules`, the ones that are on, ask a test of. */
export function surfacesAsked(rules: readonly RuleSpec[]): SurfacesAsked {
  const asked = new Set(
    rules
      .filter(({ options }) => options === testDiscoveryOptions)
      .flatMap(({ surface }) => surface),
  );
  return {
    skills: asked.has("skill"),
    agents: asked.has("subagent"),
    hooks: asked.has("hook"),
    outputStyles: asked.has("output-style"),
  };
}

/** What every plugin of the run leaves untested. */
export function untestedSurfaces(
  from: From & Pick<RepoSource, "plugins">,
  o: TestDiscovery,
): UntestedSurfaces {
  const each = from.plugins.map((plugin) => inPlugin(from, plugin, o));
  return {
    untested: each.flatMap((e) => e.untested),
    notes: [...each.flatMap((e) => e.notes), ANOTHER_WAY],
  };
}
