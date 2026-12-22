/**
 * Type-level constraint: importing `testbud/jest` makes the matchers type-check
 * on jest's `expect`. Compiled with `tsc --noEmit` (npm run test:types).
 */
import "../../dist/jest.js";
import { expect } from "@jest/globals";
import type { HarnessTestResult } from "../../dist/harness-test.js";

declare const r: HarnessTestResult;

expect(r).toHaveCreated("DONE");

// @ts-expect-error path must be a string
expect(r).toHaveCreated(123);
