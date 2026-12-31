/**
 * The skills and subagents the real `cursor-agent` has, with no account: it is
 * started against a server on this machine that signs it in, names one model
 * and asks for its context, as Cursor's own server does.
 *
 * WHAT IT SHOWS, AND WHAT IT CANNOT. The answer names every skill file, each
 * with its description or with the reason the program refused it ("Description
 * is required"). The list the model reads is written by Cursor's server, which
 * nothing here sees; a refused skill reaches that server with no description
 * and no name but its path. A subagent comes with its name and whatever stands
 * for its description, an empty one included.
 *
 * The message shapes are the few fields this needs, read off the program
 * (2026.12.23-045d656).
 */
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { createServer as createHttp2 } from "node:http2";
import { connect, createServer as createTcp, type Server } from "node:net";
import { basename, dirname } from "node:path";
import type { Readable, Writable } from "node:stream";
import { gunzipSync } from "node:zlib";

import * as Schema from "effect/Schema";
import protobuf from "protobufjs";

import type {
  AgentSession,
  SkillOffer,
} from "./loaded-session.test-support.js";

const { root } = protobuf.parse(`
  syntax = "proto3";
  message Skill {
    string path = 1; string parse_error = 4; bool only_by_hand = 8;
  }
  message Subagent { string path = 1; string name = 2; string description = 3; }
  message Context { repeated Subagent subagents = 22; repeated Skill skills = 29; }
  message Success { Context context = 1; }
  message Result { Success success = 1; }
  message ExecAnswer { Result context = 10; }
  message FromAgent { ExecAnswer exec = 2; }

  message Empty {}
  message ExecAsk { uint32 id = 1; Empty context = 10; string exec_id = 15; }
  message ToAgent { ExecAsk exec = 2; }
  message Model { string id = 1; string shown_id = 3; string name = 4; }
  message Models { Model model = 1; }
`);

const encoded = (type: string, value: Readonly<Record<string, unknown>>) =>
  Buffer.from(root.lookupType(type).encode(value).finish());

const Answer = Schema.Struct({
  exec: Schema.Struct({
    context: Schema.Struct({
      success: Schema.Struct({
        context: Schema.Struct({
          subagents: Schema.optional(
            Schema.Array(Schema.Struct({ name: Schema.String })),
          ),
          skills: Schema.optional(
            Schema.Array(
              Schema.Struct({
                path: Schema.String,
                parseError: Schema.optional(Schema.String),
                onlyByHand: Schema.optional(Schema.Boolean),
              }),
            ),
          ),
        }),
      }),
    }),
  }),
});
type Context = typeof Answer.Type.exec.context.success.context;
const isAnswer = Schema.is(Answer);

/** A frame on a stream: one byte of flags, four of length, the message. */
const HEAD = 5;
const GZIPPED = 1;
const framed = (message: Buffer): Buffer => {
  const head = Buffer.alloc(HEAD);
  head.writeUInt32BE(message.length, 1);
  return Buffer.concat([head, message]);
};

/** The context in the first whole frame that answers for the context, if it came. */
function contextIn(stream: Buffer): Context | null {
  if (stream.length < HEAD) return null;
  const end = HEAD + stream.readUInt32BE(1);
  if (stream.length < end) return null;
  const body = stream.subarray(HEAD, end);
  const message = root
    .lookupType("FromAgent")
    .decode((stream.readUInt8(0) & GZIPPED) === 0 ? body : gunzipSync(body))
    .toJSON();
  return isAnswer(message)
    ? message.exec.context.success.context
    : contextIn(stream.subarray(end));
}

const part = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const NEVER_EXPIRES = 4_102_444_800;
const TOKEN = `${part({ alg: "HS256" })}.${part({ sub: "a|b", exp: NEVER_EXPIRES })}.x`;

const MODEL = encoded("Models", {
  model: { id: "test", shownId: "test", name: "Test" },
});
const ASK_CONTEXT = framed(
  encoded("ToAgent", { exec: { id: 1, context: {}, execId: "context" } }),
);

/** What a plain request is answered with; an empty message is one, too. */
function reply(url: string, type: string): Buffer {
  if (url.endsWith("/exchange_user_api_key"))
    return Buffer.from(
      JSON.stringify({ accessToken: TOKEN, refreshToken: TOKEN }),
    );
  if (type.includes("json")) return Buffer.from("{}");
  return /Get(?:UsableModels|DefaultModelForCli)$/.test(url)
    ? MODEL
    : Buffer.alloc(0);
}

/** What a request has over HTTP/1 and HTTP/2 alike. */
type Listener = (
  req: Readable & { url?: string; headers: IncomingHttpHeaders },
  res: Writable & { setHeader: (name: string, value: string) => unknown },
) => void;

const answering =
  (found: (context: Context) => void): Listener =>
  (req, res) => {
    const type = req.headers["content-type"] ?? "application/json";
    res.setHeader("content-type", type);
    if (!type.startsWith("application/connect")) {
      req.resume().on("end", () => res.end(reply(req.url ?? "", type)));
      return;
    }
    res.write(ASK_CONTEXT);
    let stream = Buffer.alloc(0);
    req.on("data", (chunk: Buffer) => {
      stream = Buffer.concat([stream, chunk]);
      const context = contextIn(stream);
      if (context !== null) found(context);
    });
  };

const HOST = "127.0.0.1";
const listening = (server: Server): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, HOST, () => {
      const at = server.address();
      resolve(typeof at === "object" && at !== null ? at.port : 0);
    });
  });

/** One port for both: it signs in over HTTP/1 and runs over bare HTTP/2. */
async function serve(listener: Listener) {
  const one = createServer(listener);
  const two = createHttp2(listener);
  const [onePort, twoPort] = await Promise.all([
    listening(one),
    listening(two),
  ]);
  const front = createTcp((socket) => {
    socket.once("data", (first: Buffer) => {
      socket.pause();
      const to = first.toString("latin1").startsWith("PRI ")
        ? twoPort
        : onePort;
      const inner = connect(to, HOST, () => {
        inner.write(first);
        socket.pipe(inner).pipe(socket);
      });
      const drop = () => {
        socket.destroy();
        inner.destroy();
      };
      socket.on("error", drop).on("close", drop);
      inner.on("error", drop);
    });
  });
  return {
    url: `http://${HOST}:${await listening(front)}`,
    [Symbol.dispose]() {
      for (const server of [front, one, two]) server.close();
    },
  };
}

const TIMEOUT_MS = 45_000;

/** The program, reaching only `url`: no proxy, and no account in its home. */
const start = (url: string, { cwd, home, plugin }: AgentSession) =>
  spawn(
    "cursor-agent",
    [
      ...["-e", url, "--api-key", "none", "--trust"],
      ...(plugin === undefined ? [] : ["--plugin-dir", plugin]),
      ...["-p", "hi"],
    ],
    {
      cwd,
      env: { PATH: process.env["PATH"], HOME: home },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: TIMEOUT_MS,
    },
  );

/** Fails when the program ends first, with what it printed. */
const ended = (agent: ReturnType<typeof start>): Promise<never> =>
  new Promise((_, reject) => {
    let said = "";
    for (const out of [agent.stdout, agent.stderr])
      out.on("data", (chunk: Buffer) => (said += chunk.toString()));
    agent.on("error", reject);
    agent.on("close", () => {
      reject(new Error(`cursor-agent ended with no context: ${said}`));
    });
  });

/** What one start of the program has for the model. */
async function contextOf(session: AgentSession): Promise<Context> {
  mkdirSync(session.home, { recursive: true });
  const heard = new EventEmitter<{ context: [Context] }>();
  const answered = new Promise<Context>((resolve) => {
    heard.once("context", resolve);
  });
  using server = await serve(
    answering((context) => {
      heard.emit("context", context);
    }),
  );
  const agent = start(server.url, session);
  try {
    return await Promise.race([answered, ended(agent)]);
  } finally {
    agent.kill("SIGKILL");
  }
}

export const cursorOffers: SkillOffer = async (session) =>
  ((await contextOf(session)).skills ?? [])
    .filter((s) => s.parseError === undefined && s.onlyByHand !== true)
    .map((s) => basename(dirname(s.path)));

/** The names of the subagents it has: its own, a project's and a plugin's. */
export const cursorAgents = async (
  session: AgentSession,
): Promise<readonly string[]> =>
  ((await contextOf(session)).subagents ?? []).map(({ name }) => name);
