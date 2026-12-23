/**
 * The spelling to write instead of a request field that moved: the harness's
 * own options are in the harness value, and what a run installs is a list of
 * extensions. A request that still has the old field is refused, as any
 * unknown field is, with the new spelling beside the refusal.
 *
 * Pure.
 */
const shown = (value: unknown): string => JSON.stringify(value) ?? "...";

type Fix = (value: unknown, field: string) => string;

const asOption: Fix = (value, field) =>
  `it is an option of the harness: write harness: <the harness's function>({ ${field}: ${shown(value)} })`;

const asExtension =
  (kind: "plugin" | "skills"): Fix =>
  (value) => {
    const dirs: readonly unknown[] = Array.isArray(value) ? value : [value];
    const each = dirs.map((dir) => `{ kind: "${kind}", dir: ${shown(dir)} }`);
    return `write extensions: [${each.join(", ")}]`;
  };

const MOVED: ReadonlyMap<string, Fix> = new Map(
  Object.entries({
    plugin: asExtension("plugin"),
    skillsDir: asExtension("skills"),
    settings: asOption,
    tools: asOption,
    allowedTools: asOption,
    permissionMode: asOption,
  }),
);

/** Why the first moved field of `raw` is refused, or undefined where it has none. */
export function movedFieldWhy(raw: object): string | undefined {
  const moved = Object.entries(raw).flatMap(([field, value]) => {
    const fix = value === undefined ? undefined : MOVED.get(field);
    return fix === undefined
      ? []
      : [`unknown field ${field}: ${fix(value, field)}`];
  });
  return moved.at(0);
}
