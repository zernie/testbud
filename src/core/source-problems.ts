/**
 * Whether an adapter's own reading of its surfaces
 * (`PluginLayout.experimental_sources`) survives a repository it did not
 * expect: an empty one, and files that hold something else. A source says "not
 * loaded" there; throwing loses every entry it had found.
 */
import { SESSION_SKILL_FILE, type PluginLayout } from "./layout.js";
import { MARKDOWN } from "./markdown-surfaces.js";
import type {
  FoundSurface,
  SurfaceRecords,
  SurfaceRepo,
  SurfaceSource,
} from "./surface-source.js";

type Kind = keyof SurfaceRecords;

/** One file of each format an adapter is likely to look for. */
const NAMES = [SESSION_SKILL_FILE, "x.md", "x.json", "x.yaml", "x.toml"];

/** What those files hold: nothing, no format at all, and the wrong shape in a right one. */
const GARBAGE = ["", "\u0000: [", "null", "[]", '{"skills":null}'];

const EMPTY: SurfaceRepo = { files: () => [], read: () => null };

const holding = (text: string): SurfaceRepo => ({
  files: (dir) => NAMES.map((name) => (dir === "" ? name : `${dir}/${name}`)),
  read: () => text,
});

/** `problem` with what `run` threw, or nothing. */
function thrownBy(problem: string, run: () => void): readonly string[] {
  try {
    run();
    return [];
  } catch (e) {
    return [`${problem}: ${String(e)}`];
  }
}

/** Finding and parsing over one repository, as the scan does it. */
function runOver<K extends Kind>(
  kind: K,
  source: SurfaceSource<SurfaceRecords[K]>,
  layout: PluginLayout,
) {
  const discover = (repo: SurfaceRepo): readonly FoundSurface[] => {
    const listed = repo
      .files("x")
      .slice(0, 1)
      .map((path): FoundSurface => ({ kind: "loaded", entry: { path } }));
    return source.discover?.({ repo, layout, roots: [], listed }) ?? listed;
  };
  const parse = (repo: SurfaceRepo, text: string): void => {
    const loaded = discover(repo).filter((f) => f.kind === "loaded");
    loaded.forEach(({ entry }) => {
      const asMarkdown = () => MARKDOWN[kind](text, {});
      source.parse?.({ entry, text, repo, asMarkdown });
    });
  };
  return { discover, parse };
}

function problemsOf<K extends Kind>(
  layout: PluginLayout,
  kind: K,
  source: SurfaceSource<SurfaceRecords[K]>,
): readonly string[] {
  const field = `layout.experimental_sources.${kind}`;
  const { discover, parse } = runOver(kind, source, layout);
  const onEmpty = `${field}.discover threw on an empty repository`;
  return [
    ...thrownBy(onEmpty, () => discover(EMPTY)),
    ...GARBAGE.flatMap((text) => {
      const what = `threw on files holding ${JSON.stringify(text)}`;
      const repo = holding(text);
      const found = thrownBy(`${field}.discover ${what}`, () => discover(repo));
      return found.length > 0
        ? found
        : thrownBy(`${field}.parse ${what}`, () => {
            parse(repo, text);
          });
    }),
  ];
}

/** Every way the layout's own sources fail on a stranger's files, in words for their author. */
export function sourceProblems(layout: PluginLayout): readonly string[] {
  const { skill, agent, command } = layout.experimental_sources ?? {};
  return [
    ...(skill === undefined ? [] : problemsOf(layout, "skill", skill)),
    ...(agent === undefined ? [] : problemsOf(layout, "agent", agent)),
    ...(command === undefined ? [] : problemsOf(layout, "command", command)),
  ];
}
