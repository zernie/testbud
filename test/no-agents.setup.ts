/** Runs before each file of the `unit` project: see `no-agents.ts`. */
import { delimiter } from "node:path";

import { expect } from "vitest";

import {
  agentAccess,
  olderFiles,
  STUBS_ENV,
} from "../src/testing/real-agent-files.test-support.js";
import { PLAIN_PATH_ENV } from "./no-agents.js";

const file = expect.getState().testPath ?? "";
const plain = process.env[PLAIN_PATH_ENV] ?? "";
process.env["PATH"] =
  agentAccess(file, olderFiles()) === "none"
    ? `${process.env[STUBS_ENV] ?? ""}${delimiter}${plain}`
    : plain;
