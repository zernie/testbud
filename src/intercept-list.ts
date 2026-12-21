/**
 * The deny hook of a `RunRequest.interceptTools` run: its list file, read
 * strictly, and its decision for one before-a-tool-call event, which fails
 * CLOSED. A list it cannot read, an entry it cannot read whole, or an event
 * that names no tool denies the call: letting it run would run a tool the eval
 * promised to deny. The older env path (`interceptHookDecision`) stays as it
 * was, failing open.
 *
 * This module is on a hook's path (`hook-runtime intercept-tool <list-file>`,
 * once per tool call), so it parses by hand rather than load Effect, as the
 * `local/no-hand-rolled-guard` rule allows a hook-path module to.
 */
import type { ArgMatcher } from "./arg-match.js";
import {
  decideIntercept,
  type InterceptDecision,
  type ToolIntercept,
} from "./tool-intercept.js";

/** The intercept list file, as the hook found it. */
export type InterceptListRead =
  | { readonly kind: "read"; readonly text: string }
  | { readonly kind: "unreadable"; readonly why: string };

type Fields = Readonly<Record<string, unknown>>;
type MatchValue = ArgMatcher[string];

const fieldsOf = (v: unknown): Fields | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? { ...v }
    : undefined;

/** `text` as JSON, or undefined when it is not JSON. Pure. */
function jsonOf(text: string): { readonly value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

/** A RegExp from its `{ re, flags }` wire form, or undefined. Pure. */
function regExpOf(f: Fields | undefined): Readonly<RegExp> | undefined {
  const { re, flags } = f ?? {};
  if (typeof re !== "string" || typeof flags !== "string") return undefined;
  try {
    return new RegExp(re, flags);
  } catch {
    return undefined;
  }
}

/** A scalar `when` value: a string, a boolean or a finite number. Pure. */
const isScalar = (v: unknown): v is string | boolean | number =>
  typeof v === "string" ||
  typeof v === "boolean" ||
  (typeof v === "number" && Number.isFinite(v));

/** One `when` value of the list file: a scalar, or a RegExp as `{ re, flags }`. Pure. */
const matchValueOf = (v: unknown): Readonly<MatchValue> | undefined =>
  isScalar(v) ? v : regExpOf(fieldsOf(v));

/** A `when` of the list file, or undefined when any value is not one. Pure. */
function matcherOf(w: unknown): Readonly<ArgMatcher> | undefined {
  const f = fieldsOf(w);
  if (f === undefined) return undefined;
  const entries = Object.entries(f).flatMap(([k, v]) => {
    const value = matchValueOf(v);
    return value === undefined ? [] : [[k, value] as const];
  });
  return entries.length === Object.keys(f).length
    ? Object.fromEntries(entries)
    : undefined;
}

/** The `when` of an entry: absent, read, or unreadable. Pure. */
const whenOf = (
  w: unknown,
): { readonly when?: Readonly<ArgMatcher> } | undefined => {
  if (w === undefined) return {};
  const when = matcherOf(w);
  return when === undefined ? undefined : { when };
};

/** One entry of the list file, or undefined when it is not a whole one. Pure. */
function interceptOf(item: unknown): ToolIntercept | undefined {
  const f = fieldsOf(item);
  const { tool, denyReason } = f ?? {};
  const when = whenOf(f?.["when"]);
  const named = typeof tool === "string" && tool.trim() !== "";
  const reasoned = denyReason === undefined || typeof denyReason === "string";
  if (!named || !reasoned || when === undefined) return undefined;
  return { tool, ...(denyReason === undefined ? {} : { denyReason }), ...when };
}

/**
 * The list file's intercepts, or why it is not one. Strict, unlike the env
 * path's `parseIntercepts`: an entry it cannot read whole makes the whole list
 * unreadable, since skipping it would let the call it names run. Pure.
 */
export function parseInterceptList(
  text: string,
): readonly ToolIntercept[] | { readonly why: string } {
  const json = jsonOf(text);
  if (json === undefined) return { why: "it is not JSON" };
  if (!Array.isArray(json.value)) return { why: "it is not a list" };
  const read: readonly (ToolIntercept | undefined)[] =
    json.value.map(interceptOf);
  const bad = read.findIndex((i) => i === undefined);
  return bad >= 0
    ? { why: `entry ${String(bad)} is not an intercept` }
    : read.filter((i) => i !== undefined);
}

/** The deny that stands in for a decision the hook could not make. */
const deniedUnread = (why: string): InterceptDecision => ({
  intercept: true,
  denyReason: `testbud denied this tool call because its intercept hook could not decide it (${why}); it was NOT executed`,
});

/** The event's tool name and input, or why it names no tool. Pure. */
function callOf(
  rawEvent: string,
):
  | { readonly tool: string; readonly input: unknown }
  | { readonly why: string } {
  const json = jsonOf(rawEvent);
  if (json === undefined) return { why: "the event on stdin is not JSON" };
  const { tool_name: tool, tool_input: input } = fieldsOf(json.value) ?? {};
  return typeof tool === "string" && tool !== ""
    ? { tool, input: input ?? {} }
    : { why: "the event names no tool" };
}

/** The list the hook was handed, or why it denies everything. Pure. */
function listOf(
  list: InterceptListRead,
): readonly ToolIntercept[] | { readonly why: string } {
  if (list.kind === "unreadable")
    return { why: `the intercept list is unreadable: ${list.why}` };
  const read = parseInterceptList(list.text);
  return "why" in read
    ? { why: `the intercept list is not one: ${read.why}` }
    : read;
}

/**
 * The deny hook's decision for one event against the list file. Fails CLOSED:
 * a list it cannot read or parse, or an event with no tool name, denies the
 * call. Pure.
 */
export function interceptListDecision(
  rawEvent: string,
  list: InterceptListRead,
): InterceptDecision {
  const intercepts = listOf(list);
  if ("why" in intercepts) return deniedUnread(intercepts.why);
  const call = callOf(rawEvent);
  return "why" in call
    ? deniedUnread(call.why)
    : decideIntercept(call.tool, call.input, intercepts);
}

/**
 * The decision `decide` makes, or a deny when it throws: the hook's own
 * failure must never let the call run, and a deny hook that crashed with
 * any other exit code would let the harness run it. Pure but for `decide`.
 */
export function decidedOrDenied(
  decide: () => InterceptDecision,
): InterceptDecision {
  try {
    return decide();
  } catch (e) {
    return deniedUnread(
      `it failed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
