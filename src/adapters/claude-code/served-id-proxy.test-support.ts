/**
 * A stand-in for a model endpoint that answers under another model id than
 * the one asked for: a proxy in front of the scripted mock (`startMock`) that
 * rewrites the `model` of every response it relays. The mock itself answers
 * `model: <the request's model>`, so a run against it alone can never show a
 * served id that differs from the requested one, which is exactly what the
 * served-model tests need to see: a dated snapshot (the same model, spelled as
 * the endpoint spells it) and another model (a substitution).
 *
 * `served` is asked once per relayed MAIN-LOOP response with its 1-based
 * number, so a test can switch the id from the second request on (a usage cap
 * that lands mid-eval). A side-channel request (no `tools`) is relayed as the
 * mock answered it. A `served` that gives no id is an endpoint without that
 * model, which answers 404 as the Messages API does.
 *
 * Test support only: never shipped, never a public mock option.
 */
import http from "node:http";

import { isMainLoopRequest } from "../../mock-model.js";

/**
 * The served id for the `n`th main-loop response, given the id the request
 * asked for; `null` when the endpoint has no such model.
 */
export type ServedIdFor = (n: number, asked: string) => string | null;

/** A running proxy: its base URL and how to stop it. */
export interface ServedIdProxy {
  readonly url: string;
  close(): void;
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** A response object with its `model` (top level, or under `message`) set to `to`. */
function withModel(body: unknown, to: string): unknown {
  if (!isObject(body)) return body;
  if (typeof body.model === "string") return { ...body, model: to };
  const message = body.message;
  if (isObject(message) && typeof message.model === "string")
    return { ...body, message: { ...message, model: to } };
  return body;
}

/** One SSE line, its `data:` JSON payload rewritten when it is one. */
function sseLine(line: string, to: string): string {
  const prefix = "data: ";
  if (!line.startsWith(prefix)) return line;
  const data = parseJson(line.slice(prefix.length));
  return data === undefined
    ? line
    : `${prefix}${JSON.stringify(withModel(data, to))}`;
}

/** The mock's response body with every model id it carries set to `to`. */
function rewritten(body: string, contentType: string, to: string): string {
  if (contentType.includes("text/event-stream"))
    return body
      .split("\n")
      .map((l) => sseLine(l, to))
      .join("\n");
  const json = parseJson(body);
  return json === undefined ? body : JSON.stringify(withModel(json, to));
}

/** What the Messages API answers for a model it does not have. */
const noSuchModel = (asked: string) => ({
  status: 404,
  type: "application/json",
  body: JSON.stringify({
    type: "error",
    error: { type: "not_found_error", message: `model: ${asked}` },
  }),
});

/** POST/GET `body` to `target` and collect the whole answer. */
function relay(
  target: URL,
  req: http.IncomingMessage,
  body: string,
): Promise<{
  readonly status: number;
  readonly type: string;
  readonly body: string;
}> {
  return new Promise((done, fail) => {
    const out = http.request(
      target,
      { method: req.method, headers: { ...req.headers, host: target.host } },
      (res) => {
        let text = "";
        res.setEncoding("utf-8");
        res.on("data", (c: string) => (text += c));
        res.on("end", () => {
          done({
            status: res.statusCode ?? 502,
            type: res.headers["content-type"] ?? "",
            body: text,
          });
        });
      },
    );
    out.on("error", fail);
    out.end(body);
  });
}

/** Start the proxy in front of the mock at `upstream`. */
export function startServedIdProxy(
  upstream: string,
  served: ServedIdFor,
): Promise<ServedIdProxy> {
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf-8");
    req.on("data", (c: string) => (body += c));
    req.on("end", () => {
      const sent = parseJson(body);
      const asked =
        isObject(sent) && typeof sent.model === "string" ? sent.model : "";
      const main = isObject(sent) && isMainLoopRequest(sent);
      const to = main ? served(++n, asked) : undefined;
      const target = new URL(req.url ?? "/", upstream);
      const answer =
        to === null
          ? Promise.resolve(noSuchModel(asked))
          : relay(target, req, body);
      answer.then(
        (r) => {
          res.writeHead(r.status, { "content-type": r.type });
          res.end(
            typeof to === "string" ? rewritten(r.body, r.type, to) : r.body,
          );
        },
        (e: unknown) => {
          res.writeHead(502, { "content-type": "text/plain" });
          res.end(String(e));
        },
      );
    });
  });
  return new Promise((ready) => {
    server.listen(0, "127.0.0.1", () => {
      const at = server.address();
      const port = typeof at === "object" && at !== null ? at.port : 0;
      ready({
        url: `http://127.0.0.1:${String(port)}`,
        close: () => server.close(),
      });
    });
  });
}
