/**
 * testbud — hook settings normalization (the typed boundary for shipped hooks).
 *
 * A repo's hooks ship as raw, untrusted, parsed JSON/TOML — `unknown` at the
 * loader edge (`LoadedPlugin.settings.hooks`). Rather than have every detector
 * re-walk that `unknown` with inline casts (parse-don't-validate violated N
 * times), this parses it ONCE at the boundary into a typed, flattened
 * `HookRegistration[]` that the walkers consume.
 *
 * HARNESS-AGNOSTIC BY TOLERANCE, NOT BY A PORT. Two shipping shapes exist:
 *   - Claude Code (JSON):  `{ Event: [{ matcher, hooks: [{ command }] }] }`
 *   - Codex (TOML):        `{ Event: [{ command }] }`  (`[[hooks.Event]] command=…`)
 * A single tolerant reader absorbs both — a missing `hooks` array means the
 * entry itself is the lone command holder. The difference is small enough that
 * one parser covers it, so we deliberately DON'T add a per-harness port for it
 * (rule-of-three / YAGNI: design the neutral shape first, defer the abstraction
 * until a harness needs a genuinely divergent shape). If one ever does, this is
 * the single seam to lift behind the layout/dialect.
 *
 * Pure + fully testable (no IO); the script resolution that turns a `command`
 * into an on-disk path stays in the caller (it needs the plugin root + fs).
 */

/**
 * One flattened hook registration: a single command bound to an event, with its
 * optional matcher. The neutral form every hook detector reads — CC-nested and
 * Codex-flat both collapse to this.
 */
export interface HookRegistration {
  /** The event the hook registers under, e.g. `"PreToolUse"`. */
  readonly event: string;
  /** The tool/path matcher, or `null` when the entry declares none. */
  readonly matcher: string | null;
  /** The shell command the hook runs (non-empty). */
  readonly command: string;
  /**
   * The hook's CONDITION as written — Claude Code's `if`, a permission-rule
   * pattern like `"Bash(git push *--force*)"` — or `null` when unconditional.
   *
   * 🔴 THIS FIELD WAS SILENTLY DROPPED, and that was half a real defect. Everything
   * downstream reads registrations, so a key this boundary discards is a key the
   * whole tool is blind to: a published guard whose body denies unconditionally
   * but whose `if` only ever fires on a force push was reported by
   * `verifyGuardrail` as blocking `rm -rf /` and `cat ~/.ssh/id_rsa` too. Carrying
   * it is parse-don't-validate doing its job — read once, here, not re-walked (or
   * forgotten) per detector. See `core/hook-condition.ts`.
   *
   * The KEY is read tolerantly like `matcher`/`command`, per this module's
   * documented no-port stance; the harness that spells it and the semantics that
   * evaluate it live on `HookProtocol.condition`, and a test binds the two so the
   * spelling cannot drift.
   */
  readonly condition: string | null;
  /**
   * The handler's failure policy as written — Claude Code's `onFailure`
   * (`"block"` / `"continue"`) — absent when the handler carries none. Read
   * here for the same reason as `condition`: a key this boundary drops is a key
   * every reader is blind to, and a compiled line's identity includes it (a
   * gate whose `"block"` was deleted fails open, and must read as edited).
   */
  readonly onFailure?: string;
}

/**
 * The config key a hook's condition is written under. Read here rather than from
 * the port for the same reason `matcher` and `command` are: this reader is
 * harness-agnostic BY TOLERANCE (see the module header), and one shared spelling
 * is cheaper than threading a port through every caller. `hook-condition.test.ts`
 * asserts it equals `claudeCodeHookCondition.field`, so a rename fails a test
 * instead of quietly reading nothing. The day a harness spells it differently,
 * this constant is the single seam to lift behind the port.
 */
const CONDITION_KEY = "if";

/** The config key a handler's failure policy is written under (see {@link HookRegistration.onFailure}). */
const ON_FAILURE_KEY = "onFailure";

/** True for a non-null, non-array object. */
function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** The string `matcher` of an entry, or `null` when absent/empty. */
function entryMatcher(entry: Record<string, unknown>): string | null {
  const m = entry.matcher;
  return typeof m === "string" && m.length > 0 ? m : null;
}

/**
 * Flatten ONE `{ event: [...] }` group's entry into registrations. Tolerant of
 * both shapes: a Claude Code entry nests `hooks: [{command}]`; a Codex flat
 * entry IS the command holder (no `hooks` array), so the entry stands in for it.
 */
function flattenEntry(event: string, entry: unknown): HookRegistration[] {
  if (!isRecord(entry)) return [];
  const matcher = entryMatcher(entry);
  const nested = entry.hooks;
  const holders: unknown[] = Array.isArray(nested) ? nested : [entry];
  const out: HookRegistration[] = [];
  for (const h of holders) {
    if (!isRecord(h)) continue;
    const command = h.command;
    if (typeof command !== "string" || command.length === 0) continue;
    // The condition may sit on the ACTION (Claude Code's nested shape) or, for a
    // flat entry, on the entry itself — which is the same object, so one read
    // covers both without a second branch.
    const raw = h[CONDITION_KEY];
    const condition =
      typeof raw === "string" && raw.trim().length > 0 ? raw : null;
    const onFailure = h[ON_FAILURE_KEY];
    out.push(
      typeof onFailure === "string" && onFailure !== ""
        ? { event, matcher, command, condition, onFailure }
        : { event, matcher, command, condition },
    );
  }
  return out;
}

/**
 * Parse the raw `settings.hooks` value into typed registrations. Returns `[]`
 * for any non-object / malformed input — never throws.
 */
export function normalizeHooks(raw: unknown): HookRegistration[] {
  if (!isRecord(raw)) return [];
  const out: HookRegistration[] = [];
  for (const [event, arr] of Object.entries(raw)) {
    if (!Array.isArray(arr)) continue;
    for (const entry of arr) out.push(...flattenEntry(event, entry));
  }
  return out;
}

/**
 * A declared hook action that carries no command — `prompt`, `http`, `mcp_tool`
 * or `agent`. Real, supported actions; simply not shell processes, so no tier
 * that drives a shell can measure one.
 *
 * @public
 */
export interface NonCommandHookAction {
  /** The event it registers under. */
  readonly event: string;
  /** The tool/path matcher of the entry it sits in, or `null`. */
  readonly matcher: string | null;
  /** Its declared `type`, e.g. `"prompt"`. Never `"command"`. */
  readonly type: string;
}

/**
 * The declared actions {@link normalizeHooks} does NOT return, and why anyone
 * should care.
 *
 * 🔴 SILENCE HERE READ AS "NO HOOKS DECLARED", which is the exact false-empty a
 * guard sweep exists to prevent. Claude Code supports five action types
 * (command / http / mcp_tool / prompt / agent) and `normalizeHooks` keeps only
 * the first, correctly — the others are not shell processes and nothing that
 * spawns a shell can drive them. But a repository whose PreToolUse hooks are all
 * `prompt` actions then produced an empty registration list, and a caller that
 * reads only the length cannot tell "this repo declared no guards" from "this
 * repo declared four guards I cannot run". The first is an accusation; the
 * second is a limit of the tier. So the dropped actions are RETURNED rather than
 * discarded, and the caller reports them as declared-but-not-measured.
 *
 * A holder counts only when it declares a `type` that is not `"command"`. An
 * entry with neither a type nor a command is malformed config, not an action,
 * and calling it one would invent a hook the repository never declared.
 */
export function nonCommandHookActions(raw: unknown): NonCommandHookAction[] {
  if (!isRecord(raw)) return [];
  const out: NonCommandHookAction[] = [];
  for (const [event, arr] of Object.entries(raw)) {
    if (!Array.isArray(arr)) continue;
    for (const entry of arr) {
      if (!isRecord(entry)) continue;
      const matcher = entryMatcher(entry);
      const nested = entry.hooks;
      const holders: unknown[] = Array.isArray(nested) ? nested : [entry];
      for (const h of holders) {
        if (!isRecord(h)) continue;
        const type = h.type;
        if (typeof type !== "string" || type === "" || type === "command")
          continue;
        out.push({ event, matcher, type });
      }
    }
  }
  return out;
}

/** Distinct event names present in the raw hooks object (object-keyed shape). */
export function hookEventNames(raw: unknown): string[] {
  return isRecord(raw) ? Object.keys(raw) : [];
}

/**
 * Where a registration came from: the hooks a session of the harness runs (a
 * plugin's own, or the project's), or the project's hooks a plugin's own hide
 * (`LoadedPlugin.shadowedSettingsHooks`).
 * Both are live — the first for whoever installs the plugin, the second for
 * whoever works in it.
 */
export type HookOrigin = "loaded" | "shadowed-settings";

/**
 * One `hooks` block one harness reads, AS WRITTEN (no root variable expanded),
 * with the repo-relative file it came from. The file is the block's identity:
 * two harnesses that read one file read one block.
 */
export interface HookBlock {
  readonly origin: HookOrigin;
  readonly file: string;
  readonly hooks: unknown;
}

/** The entries `hooks` registers for `event`: none unless they are a list. */
function entriesOf(
  hooks: Readonly<Record<string, unknown>>,
  event: string,
): readonly unknown[] {
  const entries = hooks[event];
  return Array.isArray(entries) ? entries : [];
}

/**
 * The hooks of files a harness loads together, as one value: each event's
 * entries of every file, in the order of the files. One file is returned as it
 * was written, so a shape testbud does not know stays readable to its checks.
 */
function mergedHooks(loaded: readonly unknown[]): unknown {
  if (loaded.length < 2) return loaded.at(0);
  const known = loaded.filter(isRecord);
  const events = [...new Set(known.flatMap((hooks) => Object.keys(hooks)))];
  return Object.fromEntries(
    events.map((event) => [event, known.flatMap((h) => entriesOf(h, event))]),
  );
}

/**
 * The fields the loader reports from a harness's blocks: the hooks a run
 * executes, the first file they were read from, and the project's hooks a
 * plugin's own hide. A finding about one hook reads its block, which names the
 * file, never this one.
 */
export function chosenHooks(blocks: readonly HookBlock[]): {
  readonly hooks: unknown;
  readonly file: string | undefined;
  readonly shadowed: unknown;
} {
  const from = (origin: HookOrigin): readonly HookBlock[] =>
    blocks.filter((b) => b.origin === origin);
  const loaded = from("loaded");
  return {
    hooks: mergedHooks(loaded.map((b) => b.hooks)),
    file: loaded.at(0)?.file,
    shadowed: mergedHooks(from("shadowed-settings").map((b) => b.hooks)),
  };
}
