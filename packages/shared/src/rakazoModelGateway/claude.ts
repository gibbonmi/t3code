// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, t3code/no-global-process-runtime -- Vite's Node side runs this outside the Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { vendorCliInstallDirectories } from "../vendorCliInstall.ts";
import {
  type ChatRequest,
  GATEWAY_INSTRUCTIONS,
  GatewayError,
  isObject,
  parseJson,
  renderPrompt,
  replySchema,
  type TokenUsage,
} from "./chat.ts";
import type { GatewayModel } from "./models.ts";

const MAX_STDOUT_BYTES = 16 * 1024 * 1024;
const MAX_STDERR_CHARS = 64 * 1024;
const KILL_GRACE_MS = 2_000;

// Locale, home, proxy and CA settings only: no API key, token or provider variable reaches the CLI,
// so it answers with the login the user chose for it.
const PASSED_ENVIRONMENT = [
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "TMPDIR",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "XDG_RUNTIME_DIR",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "https_proxy",
  "http_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
];

function claudeEnvironment(model: GatewayModel, host: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { NO_COLOR: "1", DISABLE_AUTOUPDATER: "1" };
  for (const name of PASSED_ENVIRONMENT) {
    if (host[name] !== undefined) environment[name] = host[name];
  }
  // T3 finds a bare `claude` in these folders too, so the same install answers.
  environment.PATH = [
    host.PATH,
    ...vendorCliInstallDirectories({
      platform: process.platform,
      home: NodeOS.homedir(),
      env: host,
    }),
  ]
    .filter(Boolean)
    .join(NodePath.delimiter);
  if (model.configDirectory !== undefined) environment.CLAUDE_CONFIG_DIR = model.configDirectory;
  return environment;
}

/** One model turn and nothing else: no tools, settings, MCP, hooks, commands or saved session. */
const claudeArguments = (chat: ChatRequest) => [
  "-p",
  "--output-format",
  "json",
  "--verbose", // Prints every message of the turn, not only the result.
  "--json-schema",
  JSON.stringify(replySchema(chat)),
  "--model",
  chat.model.slug,
  ...(chat.effort ? ["--effort", chat.effort] : []),
  "--system-prompt",
  GATEWAY_INSTRUCTIONS,
  "--tools",
  "",
  "--safe-mode",
  "--setting-sources",
  "",
  "--strict-mcp-config",
  "--disable-slash-commands",
  "--no-session-persistence",
  "--permission-mode",
  "dontAsk",
  "--settings",
  JSON.stringify({ disableAllHooks: true }),
];

/** Maps the CLI's failure text to a fixed error. The raw text never leaves this function. */
function classifyFailure(text: string): GatewayError {
  if (
    /not logged in|log ?in|sign ?in|authenticat|unauthori[sz]ed|\b401\b|credential|api key/i.test(
      text,
    )
  ) {
    return new GatewayError(
      502,
      "provider_auth",
      "provider CLI is not signed in; sign in with that CLI's own login",
    );
  }
  if (/rate.?limit|usage limit|quota|\b429\b|overloaded|\b529\b/i.test(text)) {
    return new GatewayError(
      429,
      "provider_rate_limited",
      "provider is rate limited or out of quota",
    );
  }
  if (
    /model/i.test(text) &&
    /not (found|available|supported)|unknown|invalid|does not exist|access/i.test(text)
  ) {
    return new GatewayError(
      502,
      "provider_model_unavailable",
      "provider refused the requested model",
    );
  }
  return new GatewayError(502, "provider_failed", "provider CLI failed");
}

interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
}

/** Runs without a shell in its own process group, and settles only once that group is gone. */
function runCommand(input: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly stdin: string;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
}): Promise<CommandResult> {
  const { signal } = input;
  const cancelled = () =>
    signal.reason instanceof GatewayError
      ? signal.reason
      : new GatewayError(499, "client_closed", "client closed the request");
  if (signal.aborted) return Promise.reject(cancelled());
  const { promise, resolve, reject } = Promise.withResolvers<CommandResult>();
  const child = NodeChildProcess.spawn(input.command, input.args, {
    cwd: input.cwd,
    env: input.env,
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let stdoutBytes = 0;
  let failure: GatewayError | undefined;
  let forceKillTimer: NodeJS.Timeout | undefined;
  const killGroup = (killSignal: NodeJS.Signals) => {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, killSignal);
    } catch {
      // The group already exited.
    }
  };
  const stop = (error: GatewayError) => {
    if (failure !== undefined) return;
    failure = error;
    killGroup("SIGTERM");
    forceKillTimer = setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS);
  };
  const timeoutTimer = setTimeout(
    () => stop(new GatewayError(504, "provider_timeout", "provider did not answer in time")),
    input.timeoutMs,
  );
  const onAbort = () => stop(cancelled());
  // A host that exits without waiting for `close` would leave the group running.
  const onHostExit = () => killGroup("SIGKILL");
  signal.addEventListener("abort", onAbort, { once: true });
  process.once("exit", onHostExit);

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (text: string) => {
    stdoutBytes += Buffer.byteLength(text);
    if (stdoutBytes > MAX_STDOUT_BYTES) {
      stop(
        new GatewayError(502, "provider_output_too_large", "provider output exceeded the limit"),
      );
    } else stdout += text;
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (text: string) => {
    stderr += text.slice(0, MAX_STDERR_CHARS - stderr.length);
  });
  child.stdin.on("error", () => {
    // The exit status reports a CLI that stopped reading.
  });
  child.on("error", (error: NodeJS.ErrnoException) => {
    stop(
      error.code === "ENOENT"
        ? new GatewayError(502, "provider_missing", "provider CLI was not found")
        : new GatewayError(502, "provider_failed", "provider CLI could not start"),
    );
  });
  child.on("close", (exitCode) => {
    clearTimeout(timeoutTimer);
    clearTimeout(forceKillTimer);
    signal.removeEventListener("abort", onAbort);
    process.off("exit", onHostExit);
    killGroup("SIGKILL");
    if (failure === undefined) resolve({ stdout, stderr, exitCode });
    else reject(failure);
  });
  child.stdin.end(input.stdin);
  return promise;
}

const hasCalls = (output: unknown) =>
  isObject(output) && Array.isArray(output.tool_calls) && output.tool_calls.length > 0;

/**
 * The first message in which the model called a tool by its own name, in the shape of `replySchema`.
 * Claude Code has only StructuredOutput and refuses any other call, so later text answers that
 * refusal and not the caller.
 */
function readDirectCalls(messages: ReadonlyArray<unknown>) {
  const blocks = messages.flatMap((entry) => {
    const message = isObject(entry) && entry.type === "assistant" ? entry.message : undefined;
    if (!isObject(message) || !Array.isArray(message.content)) return [];
    return message.content.filter(isObject).map((block) => ({ messageId: message.id, block }));
  });
  const isDirectCall = ({ block }: (typeof blocks)[number]) =>
    block.type === "tool_use" && block.name !== "StructuredOutput";
  const first = blocks.find(isDirectCall);
  if (first === undefined) return undefined;
  // Claude Code prints one event for each block of a message.
  const said = blocks.filter(({ messageId }) => messageId === first.messageId);
  return {
    content: said.flatMap(({ block }) => (block.type === "text" ? [block.text] : [])).join("\n"),
    tool_calls: said.filter(isDirectCall).map(({ block: { name, input } }) => {
      // Haiku at times wraps the arguments the way StructuredOutput takes them.
      const isWrapped = isObject(input) && input.name === name && "arguments_json" in input;
      return { name, arguments_json: isWrapped ? input.arguments_json : JSON.stringify(input) };
    }),
  };
}

const tokens = (value: unknown) => (typeof value === "number" ? value : 0);

function parseClaudeResult(
  { stdout, stderr, exitCode }: CommandResult,
  model: GatewayModel,
): { readonly output: unknown; readonly usage: TokenUsage } {
  const printed = parseJson(stdout);
  const result: unknown = Array.isArray(printed)
    ? printed.findLast((message: unknown) => isObject(message) && message.type === "result")
    : printed;
  if (exitCode !== 0 || (isObject(result) && result.is_error === true)) {
    const reported = isObject(result) ? [result.result, result.errors] : [];
    throw classifyFailure([...reported.flat(), stderr].map(String).join("\n"));
  }
  if (!isObject(result)) {
    throw new GatewayError(502, "provider_invalid_reply", "provider returned unreadable output");
  }
  // Claude Code can answer with another model than the one asked for; it names each that ran.
  const ran = Object.keys(isObject(result.modelUsage) ? result.modelUsage : {});
  if (!ran.some((name) => name === model.slug || name.startsWith(`${model.slug}[`))) {
    throw new GatewayError(
      502,
      "provider_model_mismatch",
      "provider did not report running the requested model",
    );
  }
  if (result.structured_output === undefined) {
    throw new GatewayError(502, "provider_invalid_reply", "provider returned no structured output");
  }
  const direct = hasCalls(result.structured_output)
    ? undefined
    : readDirectCalls(Array.isArray(printed) ? printed : []);
  const usage = isObject(result.usage) ? result.usage : {};
  return {
    output: direct ?? result.structured_output,
    usage: {
      promptTokens:
        tokens(usage.input_tokens) +
        tokens(usage.cache_creation_input_tokens) +
        tokens(usage.cache_read_input_tokens),
      completionTokens: tokens(usage.output_tokens),
    },
  };
}

/** Runs one completion through Claude Code in an empty private directory, then deletes it. */
export async function runClaude(
  chat: ChatRequest,
  host: {
    readonly environment: NodeJS.ProcessEnv;
    readonly signal: AbortSignal;
    readonly timeoutMs: number;
  },
) {
  const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-rakazo-model-"));
  const onHostExit = () => NodeFS.rmSync(cwd, { recursive: true, force: true });
  process.once("exit", onHostExit);
  try {
    const result = await runCommand({
      command: chat.model.binary,
      args: claudeArguments(chat),
      env: claudeEnvironment(chat.model, host.environment),
      cwd,
      stdin: renderPrompt(chat),
      signal: host.signal,
      timeoutMs: host.timeoutMs,
    });
    return parseClaudeResult(result, chat.model);
  } finally {
    process.off("exit", onHostExit);
    await NodeFSP.rm(cwd, { recursive: true, force: true });
  }
}
