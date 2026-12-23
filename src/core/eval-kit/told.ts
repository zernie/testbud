/**
 * Reading one option of an eval by its schema, refused in words that say how to
 * write it. Shared by the eval (`./def.ts`) and its targets (`./targets.ts`).
 */
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { ownFields } from "../own-fields.js";
import { SandboxOptionSchema } from "../script-options.js";

const flat = (s: string): string => s.replace(/\s+/g, " ");

/** A failed decode's reason on one line: the schema's own words and where. */
export const schemaWhy = (cause: Cause.Cause<unknown>): string => {
  const e = Cause.squash(cause);
  return flat(e instanceof Error ? e.message : String(e));
};

/**
 * `schema`, refused in `words` (the field, its spellings, the fix) followed
 * by the schema's own reason, so a refusal says how to write the value
 * rather than which union member it missed.
 */
export const told = (schema: Schema.Decoder<unknown>, words: string) => {
  const decode = Schema.decodeUnknownExit(schema, {
    onExcessProperty: "error",
  });
  return Schema.Unknown.check(
    Schema.makeFilter((u) => {
      const r = decode(ownFields(u));
      return r._tag === "Success"
        ? undefined
        : `${words} (${schemaWhy(r.cause)})`;
    }),
  );
};

const SANDBOX_WORDS =
  'sandbox must be "auto" (the default), "strict", { external: "<what isolates it>" } or { dangerouslyUnsandboxed: "<why>" }, each statement not blank';

/** A `sandbox` option, the eval's or a target's. */
export const SandboxField = told(SandboxOptionSchema, SANDBOX_WORDS);
