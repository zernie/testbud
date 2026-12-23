/**
 * Which evals a `testbud eval` command names: a target is a file or a glob, or
 * `file::key`, one eval of a file by its key in the default export. Resolved
 * once here, then handed to each file's own process ({@link PICK_ENV}), which
 * is the first to know the keys a file has.
 *
 * Pure.
 */
import * as R from "remeda";
import * as Schema from "effect/Schema";

/** What separates a file from the name of one of its evals. */
const SEPARATOR = "::";

/** The env variable a file's process reads its picks from. */
export const PICK_ENV = "TESTBUD_EVAL_PICK";

/** The keys picked from each file, by the file as the command names it. */
export type Picks = Readonly<Record<string, readonly string[]>>;

/** The targets as files and globs, and the keys picked from some of them; or why a target is refused. */
export type Picked =
  | {
      readonly kind: "targets";
      readonly targets: readonly string[];
      readonly picks: Picks;
    }
  | { readonly kind: "refused"; readonly why: string };

/** One target: a file or a glob, or one eval of a file. */
type Target =
  | { readonly kind: "whole"; readonly path: string }
  | { readonly kind: "one"; readonly file: string; readonly key: string }
  | { readonly kind: "refused"; readonly why: string };

const refused = (target: string, why: string): Target => ({
  kind: "refused",
  why: `${JSON.stringify(target)}: ${why}`,
});

const parseTarget =
  (isFile: (path: string) => boolean) =>
  (target: string): Target => {
    // A file whose own name holds the separator is still that file.
    if (!target.includes(SEPARATOR) || isFile(target))
      return { kind: "whole", path: target };
    const [file = "", key = "", ...rest] = target.split(SEPARATOR);
    if (rest.length > 0)
      return refused(target, "an eval is `file::name`, with nothing after it");
    if (key === "")
      return refused(target, "name an eval after `::`, or drop the `::`");
    return isFile(file)
      ? { kind: "one", file, key }
      : refused(
          target,
          `\`file::name\` picks from one file, and ${JSON.stringify(file)} is not a file`,
        );
  };

/** What `targets` name. A file named whole runs whole, whatever else is picked from it. */
export function pickEvals(
  targets: readonly string[],
  isFile: (path: string) => boolean,
): Picked {
  const parsed = targets.map(parseTarget(isFile));
  const bad = parsed.find((t) => t.kind === "refused");
  if (bad !== undefined) return bad;
  const whole = parsed.flatMap((t) => (t.kind === "whole" ? [t.path] : []));
  const ones = parsed.flatMap((t) =>
    t.kind === "one" && !whole.includes(t.file) ? [t] : [],
  );
  return {
    kind: "targets",
    targets: R.unique([...whole, ...ones.map((t) => t.file)]),
    picks: R.mapValues(
      R.groupBy(ones, (t) => t.file),
      (of) => R.unique(of.map((t) => t.key)),
    ),
  };
}

const decodePicks = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Record(Schema.String, Schema.Array(Schema.String)),
  ),
);

/**
 * The keys picked from `file`, or undefined for the whole file. `raw` is what
 * the command set; one that does not parse throws, since reading it as "the
 * whole file" would run evals nobody asked for.
 */
export function picksOf(
  raw: string | undefined,
  file: string,
): readonly string[] | undefined {
  if (raw === undefined) return undefined;
  const picks = decodePicks(raw);
  return Object.hasOwn(picks, file) ? picks[file] : undefined;
}
