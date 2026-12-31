/**
 * Whether a hook matcher can match ANY tool name, decided on the matcher's own
 * syntax tree (testbud#1540). `Bash(git commit*)` reads as "Bash running git
 * commit" and is a regex that needs a space, which no tool name holds, so the
 * hook is registered and never runs.
 *
 * THE QUESTION IS ONE-SIDED ON PURPOSE. An arm is `impossible` when every
 * string it matches must hold a character no tool name can hold. That is exact
 * in the direction that accuses: such an arm selects nothing, on any tool list,
 * whether the harness anchors the matcher or not (an anchor only shrinks what
 * it matches, so anchors are ignored). `possible` claims nothing.
 *
 * THE DIALECT MATTERS. Rust's regex crate reads some JavaScript-looking text
 * another way: `Bash\>` ends at a word boundary there and needs a literal `>`
 * here, and `h/**` repeats a repetition where JavaScript refuses it. All of
 * these fired on codex-cli 0.153.0, 2026-12-27. So a matcher for a Rust harness
 * is judged only where both dialects read it the same, and is `unread` outside
 * that subset.
 *
 * Pure. The facts about one harness come from its dialect ({@link HookToolNames}).
 */
// eslint-disable-next-line local/no-linter-names -- the npm scope of a regex parser, not a linter testbud asks
import { RegExpParser, type AST } from "@eslint-community/regexpp";
import * as Option from "effect/Option";
import type { HookMatcherForm, HookToolNames } from "./matcher-facts.js";

/** What the reading asks the harness. */
type MatcherReader = Pick<HookToolNames, "readMatcher" | "nameHolds">;
type PatternForm = Extract<HookMatcherForm, { kind: "pattern" }>;

/** One alternative of a matcher, and whether any tool name can match it. */
export interface MatcherArm {
  readonly text: string;
  readonly verdict: "possible" | "impossible";
  /** Letters every name it matches holds, in this order: `Bash(git:*)` → `Bashgit`. */
  readonly needs: string;
}

/** A matcher as its harness reads it. */
export type MatcherReading =
  | { readonly kind: "arms"; readonly arms: readonly MatcherArm[] }
  /** The harness cannot compile it. */
  | { readonly kind: "malformed" }
  /** Syntax this module does not read in the harness's dialect: no verdict. */
  | { readonly kind: "unread" };

/**
 * The syntax Rust and JavaScript read alike, listed rather than what differs:
 * a construct missing here costs a finding, and one missing from a list of
 * differences called a working hook dead three times (testbud#1540). Out of it,
 * besides escapes, classes, counts and flags: a repeated anchor (`^*Bash`) and
 * a repeated repetition (`Bash???`), which fire on codex-cli 0.153.0.
 */
const SHARED_SYNTAX = new RegExp(
  [
    // A repetition of nothing, which both refuse.
    String.raw`^(?:\*\*?|[+?])?(?![*+?])(?:`,
    String.raw`(?:\||\((?!\?))(?:\*\*?|[+?])?(?![*+?])`,
    String.raw`|[\^$](?![*+?])`,
    // A character, a dot or a closed group, repeated once, lazily or as `**`.
    String.raw`|[^\\[\]{}(|^$*+?](?:\*\*|[*+?]\??)?(?![*+?])`,
    ")*$",
  ].join(""),
);

/**
 * `h/**` in JavaScript's spelling. Rust repeats the repetition, which matches
 * what one star does, and so does a lazy star, which keeps every offset.
 */
const withSingleStars = (source: string): string =>
  source.replaceAll("**", "*?");

/**
 * The regex's tree, or none when its dialect refuses it. ES2025, not the RegExp
 * of the Node testbud runs on: Claude Code compiles `(?i:bash)`, which Node 22
 * refuses.
 */
const parsePattern = Option.liftThrowable(
  (source: string): Readonly<AST.Pattern> =>
    new RegExpParser({ ecmaVersion: 2025 }).parsePattern(source),
);

/**
 * A matcher as a RegExp to TRY on names, or none when this Node cannot compile
 * it. None says nothing about the harness: ask {@link isMalformed} that.
 */
export const compileHere = Option.liftThrowable(
  (source: string) => new RegExp(source),
);

type Arms = readonly Readonly<AST.Alternative>[];

const someExcept = (arms: Arms): boolean =>
  arms.some((arm) => arm.elements.some(excepts));

/** Whether an element is `(?!…)` or `(?<!…)`, or holds one. */
function excepts(node: Readonly<AST.Element>): boolean {
  switch (node.type) {
    case "Group":
    case "CapturingGroup":
      return someExcept(node.alternatives);
    case "Quantifier":
      return excepts(node.element);
    case "Assertion":
      return (
        "alternatives" in node && (node.negate || someExcept(node.alternatives))
      );
    default:
      return false;
  }
}

/**
 * Whether the pattern says in its own syntax that something is not to match.
 * One nobody can parse says nothing.
 */
export const namesAnException = (source: string): boolean =>
  Option.exists(parsePattern(source), (p) => someExcept(p.alternatives));

/** Whether a tool name can hold this code point. */
type InName = (codePoint: number) => boolean;

/** Whether one member of `[...]` matches no character of a tool name. */
function memberIsOutside(
  member: Readonly<AST.CharacterClassElement>,
  inName: InName,
): boolean {
  switch (member.type) {
    case "Character":
      return !inName(member.value);
    case "CharacterSet":
      return setIsOutside(member, inName);
    default:
      // A range, a nested class: may hold a name's character, so no claim.
      return false;
  }
}

/** What `\s` matches: Unicode's spaces, the line ends and the byte order mark. */
const WHITESPACE: readonly number[] = Array.from(
  "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff",
  (c) => c.charCodeAt(0),
);

/** Whether a set is `\s` where no tool name can hold any space. */
const setIsOutside = (
  set: Readonly<AST.CharacterSet>,
  inName: InName,
): boolean => set.kind === "space" && !set.negate && !WHITESPACE.some(inName);

/** Whether every match of a `[...]` is a character no tool name can hold. */
const classIsOutside = (
  { negate, elements }: Readonly<AST.CharacterClass>,
  inName: InName,
): boolean =>
  !negate &&
  elements.length > 0 &&
  elements.every((m) => memberIsOutside(m, inName));

/** Whether everything one element matches holds a character no tool name can. */
function elementIsOutside(
  node: Readonly<AST.Element>,
  inName: InName,
): boolean {
  switch (node.type) {
    case "Group":
    case "CapturingGroup":
      return allOutside(node.alternatives, inName);
    case "Quantifier":
      return node.min > 0 && elementIsOutside(node.element, inName);
    case "Character":
      return !inName(node.value);
    case "CharacterSet":
      return setIsOutside(node, inName);
    case "CharacterClass":
      return classIsOutside(node, inName);
    default:
      // An anchor or a look-around only shrinks what the rest matches, and a
      // back-reference repeats what is judged where it stands.
      return false;
  }
}

const armIsOutside = (
  arm: Readonly<AST.Alternative>,
  inName: InName,
): boolean => arm.elements.some((e) => elementIsOutside(e, inName));

const allOutside = (
  arms: readonly Readonly<AST.Alternative>[],
  inName: InName,
): boolean => arms.every((arm) => armIsOutside(arm, inName));

/**
 * The characters every match of an arm holds, in order. What is optional, has
 * alternatives or is not a plain character adds nothing, so the answer can only
 * be too short, never wrong, whatever else the regex uses.
 */
function neededBy(arm: Readonly<AST.Alternative>): string {
  return arm.elements.map(neededByElement).join("");
}

function neededByElement(node: Readonly<AST.Element>): string {
  switch (node.type) {
    case "Character":
      return String.fromCodePoint(node.value);
    case "Quantifier":
      return node.min > 0 ? neededByElement(node.element) : "";
    case "Group":
    case "CapturingGroup":
      return node.alternatives.length === 1
        ? node.alternatives.map(neededBy).join("")
        : "";
    default:
      return "";
  }
}

/**
 * Whether an arm that needs `needs` may match inside `name`: its letters are
 * there in that order. Case is ignored, since a regex may ignore it too.
 */
export function mayMatch(needs: string, name: string): boolean {
  const rest = Array.from(needs.toLowerCase());
  const left = Array.from(name.toLowerCase()).reduce(
    (at, c) => (rest[at] === c ? at + 1 : at),
    0,
  );
  return left === rest.length;
}

const verdictOf = (impossible: boolean): MatcherArm["verdict"] =>
  impossible ? "impossible" : "possible";

/**
 * The regex a matcher is, in the JavaScript spelling of the same language;
 * null when it uses Rust syntax this module does not read.
 */
function sourceOf({ source, syntax }: PatternForm): string | null {
  if (syntax === "javascript") return source;
  return SHARED_SYNTAX.test(source) ? withSingleStars(source) : null;
}

/** The arms of a matcher that is compiled as a regex. */
function readPattern(form: PatternForm, inName: InName): MatcherReading {
  const source = sourceOf(form);
  if (source === null) return { kind: "unread" };
  return Option.match(parsePattern(source), {
    onNone: (): MatcherReading => ({ kind: "malformed" }),
    onSome: ({ alternatives }) => ({
      kind: "arms",
      arms: alternatives.map((arm) => ({
        text: form.source.slice(arm.start, arm.end),
        verdict: verdictOf(armIsOutside(arm, inName)),
        needs: neededBy(arm),
      })),
    }),
  });
}

/** Read a matcher the way its harness does: a list of names, or a regex. */
export function readMatcher(
  matcher: string,
  harness: MatcherReader,
): MatcherReading {
  const form = harness.readMatcher(matcher);
  if (form.kind === "pattern")
    return readPattern(form, (cp) =>
      harness.nameHolds(String.fromCodePoint(cp)),
    );
  return {
    kind: "arms",
    arms: form.names
      .filter((name) => name !== "")
      .map((text) => ({
        text,
        verdict: verdictOf(Array.from(text).some((c) => !harness.nameHolds(c))),
        needs: text,
      })),
  };
}

/**
 * The alternatives a matcher was MEANT to have, for advice only: `src/**` stops
 * a JavaScript regex from compiling, and its author still wrote arms.
 */
export function intendedArms(matcher: string): readonly string[] {
  return Option.match(parsePattern(withSingleStars(matcher)), {
    onNone: () => [matcher],
    onSome: ({ alternatives }) =>
      alternatives.map((arm) => matcher.slice(arm.start, arm.end)),
  });
}

/** Whether the harness's regex engine refuses the matcher; false when unread. */
export function isMalformed(form: HookMatcherForm): boolean {
  const source = form.kind === "pattern" ? sourceOf(form) : null;
  return source !== null && Option.isNone(parsePattern(source));
}

/** Whether a matcher, as its harness reads it, selects a tool of this name. */
export type NameVerdict = "selects" | "misses" | "malformed" | "unread";

/**
 * Try a matcher on one name. `unread` is no verdict: the harness compiles
 * syntax this module, or this Node, does not (`(?i)bash` in Rust).
 */
export function tryOn(form: HookMatcherForm, name: string): NameVerdict {
  if (form.kind === "names")
    return form.names.includes(name) ? "selects" : "misses";
  const source = sourceOf(form);
  if (source === null) return "unread";
  if (isMalformed(form)) return "malformed";
  return Option.match(compileHere(source), {
    onNone: (): NameVerdict => "unread",
    onSome: (re) => (re.test(name) ? "selects" : "misses"),
  });
}
