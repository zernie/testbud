/**
 * Writing a value into JSON with comments, keeping what the user wrote around
 * it. The parser library is handed in: the codec loads it lazily, since a
 * compiled hook reaches this module.
 */
import type { Edit, Node } from "jsonc-parser";

type Jsonc = Readonly<typeof import("jsonc-parser")>;
type JsonPath = readonly (string | number)[];
/** A place in the text. */
type Span = Readonly<Pick<Edit, "offset" | "length">>;

/** One write; `value: undefined` removes what is at `path`. */
interface Change {
  readonly path: JsonPath;
  readonly value: unknown;
}

export const isJsonObject = (
  v: unknown,
): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `v`'s members by key (an array's by index), or `null` for a plain value. */
function membersOf(v: unknown): ReadonlyMap<string | number, unknown> | null {
  if (Array.isArray(v)) return new Map(v.entries());
  return isJsonObject(v) ? new Map(Object.entries(v)) : null;
}

/** The smallest writes that turn `from` into `to`. */
function changes(
  from: unknown,
  to: unknown,
  path: JsonPath,
): readonly Change[] {
  if (from === to) return [];
  const [had, has] = [membersOf(from), membersOf(to)];
  if (!had || !has || Array.isArray(from) !== Array.isArray(to))
    return [{ path, value: to }];
  // Last first: removing an array's member moves only the ones after it.
  const gone = [...had.keys()].filter((k) => has.get(k) === undefined);
  return [
    ...gone.map((_, i) => ({
      path: [...path, gone[gone.length - 1 - i]],
      value: undefined,
    })),
    ...[...has].flatMap(([k, v]) => changes(had.get(k), v, [...path, k])),
  ];
}

const endOf = ({ offset, length }: Span): number => offset + length;

/** The comma that is the next thing after `at`, comments aside. */
function commaAfter(lib: Jsonc, text: string, at: number): readonly Span[] {
  const scanner = lib.createScanner(text, true);
  scanner.setPosition(at);
  scanner.scan();
  const offset = scanner.getTokenOffset();
  return text[offset] === "," ? [{ offset, length: 1 }] : [];
}

/** The member at `path` in the text: a property with its key, or an element. */
function memberAt(
  lib: Jsonc,
  text: string,
  path: JsonPath,
): Readonly<Node> | undefined {
  const root = lib.parseTree(text, [], { allowTrailingComma: true });
  const value = root && lib.findNodeAtLocation(root, [...path]);
  return typeof path.at(-1) === "number" ? value : value?.parent;
}

/** `span`, or its whole line when nothing else is on it. */
function withItsLine(text: string, span: Span): Span {
  const before = /\n[ \t]*$/.exec(text.slice(0, span.offset))?.[0] ?? "";
  const alone = before !== "" && /^[ \t]*\r?\n/.test(text.slice(endOf(span)));
  return alone
    ? {
        offset: span.offset - before.length,
        length: span.length + before.length,
      }
    : span;
}

/**
 * Take a member out with one comma beside it, and nothing else. The library's
 * own removal also deletes the comments up to the next member, and writes a
 * broken text for an array's last one (3.3.1).
 */
function removed(lib: Jsonc, text: string, path: JsonPath): string {
  const node = memberAt(lib, text, path);
  if (node === undefined) return text;
  const siblings = node.parent?.children ?? [];
  const previous = siblings.filter((s) => endOf(s) <= node.offset).at(-1);
  const own = commaAfter(lib, text, endOf(node));
  const comma =
    own.length > 0 || previous === undefined
      ? own
      : commaAfter(lib, text, endOf(previous));
  const touching = own.some((c) => c.offset === endOf(node));
  const spans = touching
    ? [{ offset: node.offset, length: node.length + 1 }]
    : [node, ...comma];
  return lib.applyEdits(
    text,
    spans.map((s) => ({ ...withItsLine(text, s), content: "" })),
  );
}

/** `previous` with `to` written over `from`, the value it holds. */
export function editJsonc(
  lib: Jsonc,
  previous: string,
  { from, to }: { readonly from: unknown; readonly to: unknown },
): string {
  const formattingOptions = {
    insertSpaces: !/^\t/m.test(previous),
    tabSize: 2,
  };
  return changes(from, to, []).reduce(
    (text, { path, value }) =>
      value === undefined
        ? removed(lib, text, path)
        : lib.applyEdits(
            text,
            lib.modify(text, [...path], value, { formattingOptions }),
          ),
    previous,
  );
}
