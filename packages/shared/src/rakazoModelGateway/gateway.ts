// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-date, t3code/no-global-process-runtime -- Vite's Node side runs this outside the Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type ChatRequest,
  completionBody,
  GatewayError,
  parseChatRequest,
  replyChunks,
  roleChunk,
  toAssistantReply,
} from "./chat.ts";
import { runClaude } from "./claude.ts";
import { type GatewayModels, resolveGatewayModels, type T3State } from "./models.ts";

export { readSavedT3State } from "./savedState.ts";

const HOST = "127.0.0.1";
const PORT = 11439;
const KEY_PATH = ".local/state/rakazo/t3-model-key";
const RUN_TIMEOUT_MS = 600_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_CONCURRENT_RUNS = 4;
const KEEPALIVE_MS = 15_000;
// Browsers send these. Node's fetch and the OpenAI SDK do not.
const BROWSER_HEADERS = [
  "origin",
  "sec-fetch-site",
  "sec-fetch-dest",
  "sec-fetch-user",
  "access-control-request-method",
];
const BASE_HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

export interface ModelGatewayOptions {
  readonly readState: () => Promise<T3State>;
  readonly log: {
    readonly info: (message: string) => void;
    readonly warn: (message: string) => void;
  };
  readonly environment?: NodeJS.ProcessEnv;
  readonly port?: number;
  readonly runTimeoutMs?: number;
}

interface ModelGateway {
  readonly baseUrl: string;
  /** Frees the port at once, cancels every run, and settles when no child process is left. */
  readonly close: () => Promise<void>;
}

interface LoggedRequest {
  model?: string;
  code?: string;
}

/** Opens without following links, then checks the owner and mode of the open file. */
async function readKey(home: string): Promise<string> {
  const path = NodePath.join(home, KEY_PATH);
  const refuse = (problem: string) => new Error(`the key at ~/${KEY_PATH} ${problem}`);
  const file = await NodeFSP.open(
    path,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW,
  ).catch((error: NodeJS.ErrnoException) => {
    throw refuse(`cannot be opened (${error.code ?? "unknown"})`);
  });
  try {
    const info = await file.stat();
    if (!info.isFile()) throw refuse("is not a regular file");
    if (info.uid !== process.getuid?.()) throw refuse("belongs to another user");
    if ((info.mode & 0o077) !== 0) throw refuse("must be mode 0600");
    const key = (await file.readFile("utf8")).trim();
    if (!/^[\x21-\x7e]{32,512}$/.test(key)) {
      throw refuse("must hold 32 to 512 printable characters without spaces");
    }
    return key;
  } finally {
    await file.close();
  }
}

const digest = (value: string) => NodeCrypto.createHash("sha256").update(value).digest();

const errorBody = ({ message, code, param }: GatewayError) => ({
  error: { message, type: code, code, ...(param ? { param } : {}) },
});

function sendJson(
  response: NodeHttp.ServerResponse,
  status: number,
  body: unknown,
  headers: NodeHttp.OutgoingHttpHeaders = {},
) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    ...BASE_HEADERS,
    ...headers,
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

async function readJsonBody(request: NodeHttp.IncomingMessage): Promise<unknown> {
  if (!/^application\/json\b/i.test(request.headers["content-type"] ?? "")) {
    throw new GatewayError(415, "unsupported_media_type", "Content-Type must be application/json");
  }
  const tooLarge = () => new GatewayError(413, "payload_too_large", "request body is too large");
  if (Number(request.headers["content-length"]) > MAX_BODY_BYTES) throw tooLarge();
  const chunks: Array<Buffer> = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new GatewayError(400, "invalid_json", "request body is not valid JSON");
  }
}

const modelList = ({ served }: GatewayModels) => ({
  object: "list",
  data: [...served.values()].map((model) => ({
    id: model.id,
    object: "model",
    created: 0,
    owned_by: model.instanceId,
    // Rakazo reads this field to offer a bot the model's thinking levels.
    capabilities: { thinking: { supported: model.efforts.length > 0 } },
  })),
});

/**
 * Serves T3's compatible Claude models to a local Rakazo as an OpenAI-style API, on loopback and
 * behind the gateway key. Rakazo keeps the conversation, runs every tool and asks every approval;
 * a run here is one model turn that has no tools of its own.
 *
 * Rejects when it cannot start, with a message that is safe to log and says what to fix.
 */
export async function startModelGateway({
  readState,
  log,
  environment = process.env,
  port = PORT,
  runTimeoutMs = RUN_TIMEOUT_MS,
}: ModelGatewayOptions): Promise<ModelGateway> {
  if (process.platform === "win32") {
    throw new Error("it needs POSIX file modes and process groups; run it in WSL, not on Windows");
  }
  const home = environment.HOME || NodeOS.homedir();
  const keyDigest = digest(await readKey(home));
  const shutdown = new AbortController();
  const runs = new Set<Promise<unknown>>();

  /** Every failure leaves as a fixed message. An unplanned one is logged by name only. */
  const toGatewayError = (error: unknown) => {
    if (error instanceof GatewayError) return error;
    const name = error instanceof Error ? error.name : "unknown";
    log.warn(`internal error (${name})`);
    return new GatewayError(500, "internal_error", "internal error");
  };

  const authorized = (header: string | undefined) => {
    const key = /^Bearer ([\x21-\x7e]{1,512})$/.exec(header ?? "")?.[1];
    return key !== undefined && NodeCrypto.timingSafeEqual(digest(key), keyDigest);
  };

  const loadModels = async () => {
    try {
      return resolveGatewayModels(await readState(), home);
    } catch {
      throw new GatewayError(503, "t3_state_unavailable", "T3's provider state is not readable");
    }
  };

  async function respond(
    chat: ChatRequest,
    response: NodeHttp.ServerResponse,
    logged: LoggedRequest,
  ): Promise<number> {
    const client = new AbortController();
    response.on("close", () => {
      if (!response.writableFinished) client.abort();
    });
    const answer = async () => {
      const { output, usage } = await runClaude(chat, {
        environment,
        signal: AbortSignal.any([client.signal, shutdown.signal]),
        timeoutMs: runTimeoutMs,
      });
      return { reply: toAssistantReply(output, chat), usage };
    };
    const meta = {
      completionId: `chatcmpl-${NodeCrypto.randomBytes(12).toString("hex")}`,
      created: Math.floor(Date.now() / 1000),
      modelId: chat.model.id,
    };
    if (!chat.stream) {
      const { reply, usage } = await answer();
      sendJson(response, 200, completionBody(meta, reply, usage));
      return 200;
    }
    // Headers and keepalives go out at once so a long turn does not trip the client's timeouts.
    response.writeHead(200, {
      ...BASE_HEADERS,
      "content-type": "text/event-stream; charset=utf-8",
      connection: "keep-alive",
    });
    const writeEvent = (event: unknown) => response.write(`data: ${JSON.stringify(event)}\n\n`);
    writeEvent(roleChunk(meta));
    const keepalive = setInterval(() => response.write(": keepalive\n\n"), KEEPALIVE_MS);
    try {
      const { reply, usage } = await answer();
      replyChunks(meta, reply, chat.includeUsage ? usage : undefined).forEach(writeEvent);
      response.end("data: [DONE]\n\n");
      return 200;
    } catch (error) {
      const failure = toGatewayError(error);
      writeEvent(errorBody(failure));
      response.end();
      logged.code = failure.code;
      return failure.status;
    } finally {
      clearInterval(keepalive);
    }
  }

  async function complete(
    request: NodeHttp.IncomingMessage,
    response: NodeHttp.ServerResponse,
    logged: LoggedRequest,
  ): Promise<number> {
    const chat = parseChatRequest(await readJsonBody(request), await loadModels());
    logged.model = chat.model.id;
    shutdown.signal.throwIfAborted();
    if (runs.size >= MAX_CONCURRENT_RUNS) {
      throw new GatewayError(429, "busy", "too many completions in flight");
    }
    const run = respond(chat, response, logged);
    runs.add(run);
    try {
      return await run;
    } finally {
      runs.delete(run);
    }
  }

  const server = NodeHttp.createServer();
  const { promise: listening, resolve, reject } = Promise.withResolvers<void>();
  server.once("listening", resolve);
  server.once("error", reject);
  server.listen(port, HOST);
  try {
    await listening;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    throw new Error(
      code === "EADDRINUSE"
        ? `${HOST}:${port} is in use; stop the process that holds it, then restart this one`
        : `${HOST}:${port} cannot be opened (${code ?? "unknown"})`,
      { cause: error },
    );
  }
  const { port: boundPort } = server.address() as NodeNet.AddressInfo;
  const hosts = [`${HOST}:${boundPort}`, `localhost:${boundPort}`];

  async function route(
    request: NodeHttp.IncomingMessage,
    response: NodeHttp.ServerResponse,
    logged: LoggedRequest,
  ): Promise<number> {
    const { headers, method, url } = request;
    if (!hosts.includes(headers.host ?? "")) {
      throw new GatewayError(403, "host_refused", "unexpected Host header");
    }
    if (BROWSER_HEADERS.some((name) => headers[name] !== undefined)) {
      throw new GatewayError(403, "browser_refused", "browser requests are refused");
    }
    if (!authorized(headers.authorization)) {
      throw new GatewayError(401, "unauthorized", "missing or wrong bearer key");
    }
    if (url === "/v1/models") {
      if (method !== "GET") throw new GatewayError(405, "method_not_allowed", "use GET");
      const models = await loadModels();
      const skipped = new Set(
        [...models.refused].map(([id, reason]) => `${id.slice(0, id.indexOf("/"))} (${reason})`),
      );
      log.info(
        `serves ${[...models.served.keys()].join(", ") || "no model"}` +
          (skipped.size > 0 ? `; skips models of ${[...skipped].join(", ")}` : ""),
      );
      sendJson(response, 200, modelList(models));
      return 200;
    }
    if (url === "/v1/chat/completions") {
      if (method !== "POST") throw new GatewayError(405, "method_not_allowed", "use POST");
      return await complete(request, response, logged);
    }
    throw new GatewayError(404, "not_found", "unknown route");
  }

  async function handle(request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse) {
    const startedAt = performance.now();
    const logged: LoggedRequest = {};
    let status: number;
    try {
      status = await route(request, response, logged);
    } catch (error) {
      const failure = toGatewayError(error);
      status = failure.status;
      logged.code = failure.code;
      sendJson(response, status, errorBody(failure), {
        ...(status === 401 ? { "www-authenticate": "Bearer" } : {}),
        // A refused request's body is never read, and a stopping gateway must not be asked again.
        ...(status < 500 || shutdown.signal.aborted ? { connection: "close" } : {}),
      });
    }
    const path = request.url?.split("?")[0]?.slice(0, 80);
    const elapsed = Math.round(performance.now() - startedAt);
    log.info(
      [request.method, path, status, logged.code, logged.model]
        .filter(Boolean)
        .join(" ")
        .concat(` ${elapsed}ms`),
    );
  }

  server.requestTimeout = 60_000;
  server.on("request", (request, response) => void handle(request, response));

  async function stop() {
    const closed = new Promise<void>((done) => server.close(() => done()));
    shutdown.abort(new GatewayError(503, "gateway_stopped", "the model gateway stopped"));
    await Promise.allSettled(runs);
    // The cancelled requests still have to write their last answer.
    await new Promise((done) => setImmediate(done));
    server.closeAllConnections();
    await closed;
  }
  let stopped: Promise<void> | undefined;
  const baseUrl = `http://${HOST}:${boundPort}/v1`;
  log.info(`ready at ${baseUrl}`);
  return {
    baseUrl,
    close: () => (stopped ??= stop()),
  };
}
