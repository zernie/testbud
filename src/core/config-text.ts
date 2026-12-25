/**
 * What the text of `.testbudrc.json` is: a value, nothing, or something testbud
 * cannot use, with the reason. Pure: the caller hands in the read, and a read
 * that throws (no permission, an I/O error) is a reason like a JSON typo, so
 * both take the caller's one policy for a bad config.
 */
import * as Result from "effect/Result";

/** What the config file holds. */
export type RawConfig =
  | { readonly kind: "none" }
  | { readonly kind: "read"; readonly value: unknown }
  | { readonly kind: "broken"; readonly why: string };

const broken = (what: string, e: unknown): RawConfig => ({
  kind: "broken",
  why: `${what} (${e instanceof Error ? e.message : String(e)})`,
});

/** The config in what `read` returns. */
export function rawConfigOf(read: () => string): RawConfig {
  const text = Result.try(read);
  if (Result.isFailure(text)) return broken("cannot be read", text.failure);
  if (text.success.trim() === "") return { kind: "none" };
  const value = Result.try((): unknown => JSON.parse(text.success));
  return Result.isFailure(value)
    ? broken("not valid JSON", value.failure)
    : { kind: "read", value: value.success };
}
