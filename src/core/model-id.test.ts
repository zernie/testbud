/**
 * Tests for the model-id reads (src/core/model-id.ts): a dated snapshot vs a
 * floating alias, and the family tier the model floor compares.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import { belowModelFloor, isDatedModel, modelTier } from "./model-id.js";

test("isDatedModel(): dated id is honest, floating alias is not", () => {
  assert.equal(isDatedModel("claude-haiku-4-5-20251001"), true);
  assert.equal(isDatedModel("claude-3-5-sonnet-20241022"), true);
  assert.equal(isDatedModel("haiku"), false);
  assert.equal(isDatedModel("claude-sonnet-4-6"), false); // version, not a date
});

test("modelTier ranks by family; belowModelFloor is fail-open on unknowns", () => {
  assert.equal(modelTier("haiku"), 1);
  assert.equal(modelTier("claude-haiku-4-5-20251001"), 1);
  assert.equal(modelTier("sonnet"), 2);
  assert.equal(modelTier("claude-sonnet-4-6"), 2);
  assert.equal(modelTier("opus"), 3);
  assert.equal(modelTier("some-future-model"), null); // unrankable
  // below
  assert.equal(belowModelFloor("haiku", "sonnet"), true);
  // equal / above / unknown → never "below" (fail-open)
  assert.equal(belowModelFloor("sonnet", "sonnet"), false);
  assert.equal(belowModelFloor("opus", "sonnet"), false);
  assert.equal(belowModelFloor("mystery", "sonnet"), false);
  assert.equal(belowModelFloor("haiku", "mystery"), false);
});
