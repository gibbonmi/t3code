// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- The gateway runs as plain Node code against a real loopback socket and a fake CLI process.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { type ModelGatewayOptions, readSavedT3State, startModelGateway } from "./gateway.ts";

const KEY = "test-gateway-key-0123456789abcdef0123456789";
const OPUS = "claudeAgent/claude-opus-5-5";
const SONNET = "claudeAgent/claude-sonnet-5-5";
const HAIKU = "claudeAgent/claude-haiku-4-5";

const effortModel = (slug: string, defaultEffort: string) => ({
  slug,
  name: slug,
  isCustom: false,
  capabilities: {
    optionDescriptors: [
      {
        id: "effort",
        label: "Reasoning",
        type: "select",
        options: ["low", "medium", "high", "xhigh", "max", "ultrathink"].map((id) => ({
          id,
          label: id,
          ...(id === defaultEffort ? { isDefault: true } : {}),
        })),
      },
    ],
  },
});

const claudeProvider = {
  instanceId: "claudeAgent",
  driver: "claudeAgent",
  enabled: true,
  installed: true,
  version: "2.1.352",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-04-10T00:00:00.000Z",
  models: [
    effortModel("claude-opus-5-5", "medium"),
    effortModel("claude-sonnet-5-5", "high"),
    { slug: "claude-haiku-4-5", name: "Haiku", isCustom: false, capabilities: {} },
  ],
};

const claudeReply = {
  type: "result",
  is_error: false,
  structured_output: { content: "Hello.", tool_calls: [] as ReadonlyArray<unknown> },
  usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 3 },
};

/** Records what it was given, then prints the reply the test wrote or waits to be ended. */
const FAKE_CLAUDE = `#!${process.execPath}
const fs = require("node:fs");
const folder = require("node:path").dirname(__filename);
const stdin = fs.readFileSync(0, "utf8");
const argv = process.argv.slice(2);
fs.writeFileSync(folder + "/run.json", JSON.stringify({
  argv, stdin, cwd: process.cwd(), cwdEntries: fs.readdirSync("."), environment: process.env,
}));
const { hangOnPort, stderr = "", exitCode = 0, stdout } = JSON.parse(fs.readFileSync(folder + "/reply.json", "utf8"));
if (hangOnPort) {
  const hang = "process.on('SIGTERM', () => {}); require('node:net').connect(" + hangOnPort + ", '127.0.0.1').on('error', () => {})";
  require("node:child_process").spawn(process.execPath, ["-e", hang], { stdio: "ignore" });
  require("node:net").connect(hangOnPort, "127.0.0.1").on("error", () => {});
} else {
  process.stderr.write(stderr);
  process.stdout.write(stdout ?? "");
  process.exitCode = exitCode;
}
`;

interface CliReply {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number;
  readonly hangOnPort?: number;
}

async function startFixture(options: Partial<ModelGatewayOptions> = {}) {
  const cleanup = new AsyncDisposableStack();
  const temp = cleanup.use(
    await NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "t3-gateway-test-")),
  );
  const home = await NodeFSP.realpath(temp.path);
  const keyPath = NodePath.join(home, ".local/state/rakazo/t3-model-key");
  const t3Home = NodePath.join(home, ".t3");
  const binaryPath = NodePath.join(home, "claude");
  for (const folder of [
    NodePath.dirname(keyPath),
    NodePath.join(t3Home, "userdata"),
    NodePath.join(t3Home, "caches"),
  ]) {
    await NodeFSP.mkdir(folder, { recursive: true });
  }
  await NodeFSP.writeFile(keyPath, `${KEY}\n`, { mode: 0o600 });
  await NodeFSP.writeFile(binaryPath, FAKE_CLAUDE, { mode: 0o700 });

  const saveSettings = (settings: Record<string, unknown> = {}, instance = {}) =>
    NodeFSP.writeFile(
      NodePath.join(t3Home, "userdata/settings.json"),
      JSON.stringify({
        providerInstances: {
          claudeAgent: { driver: "claudeAgent", config: { binaryPath }, ...instance },
        },
        ...settings,
      }),
    );
  const saveProvider = (changes: Record<string, unknown> = {}) => {
    const provider = {
      ...claudeProvider,
      continuation: { groupKey: `claude:home:${home}/.claude` },
      ...changes,
    };
    return NodeFSP.writeFile(
      NodePath.join(t3Home, `caches/${provider.instanceId}.json`),
      JSON.stringify(provider),
    );
  };
  const setReply = (reply: CliReply) =>
    NodeFSP.writeFile(NodePath.join(home, "reply.json"), JSON.stringify(reply));
  /** A successful run that reports `slug` as the model that answered. */
  const answerAs = (slug: string, output: object = claudeReply.structured_output) =>
    setReply({
      stdout: JSON.stringify({
        ...claudeReply,
        structured_output: output,
        modelUsage: { [slug]: {} },
      }),
    });
  await Promise.all([saveSettings(), saveProvider(), answerAs("claude-opus-5-5")]);

  const messages: Array<string> = [];
  const log = (message: string) => void messages.push(message);
  const start = (overrides: Partial<ModelGatewayOptions> = {}) =>
    startModelGateway({
      readState: () => readSavedT3State(t3Home),
      log: { info: log, warn: log },
      environment: { HOME: home, PATH: process.env.PATH },
      port: 0,
      ...options,
      ...overrides,
    });
  const gateway = await start();
  cleanup.defer(gateway.close);
  const headers = { authorization: `Bearer ${KEY}`, "content-type": "application/json" };
  const complete = (body: object = {}, init: RequestInit = {}) =>
    fetch(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: OPUS, messages: [{ role: "user", content: "hi" }], ...body }),
      ...init,
    });
  return {
    home,
    keyPath,
    gateway,
    messages,
    start,
    saveSettings,
    saveProvider,
    setReply,
    answerAs,
    complete,
    listModels: () => fetch(`${gateway.baseUrl}/models`, { headers }),
    readRun: () =>
      JSON.parse(NodeFS.readFileSync(NodePath.join(home, "run.json"), "utf8")) as {
        argv: Array<string>;
        stdin: string;
        cwd: string;
        cwdEntries: Array<string>;
        environment: Record<string, string>;
      },
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  };
}

const flagValue = (argv: ReadonlyArray<string>, flag: string) =>
  argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined;

const errorOf = async (response: Response) => {
  const { error } = (await response.json()) as { error: { code: string; message: string } };
  return { status: response.status, code: error.code, message: error.message };
};

const functionTool = (name: string) => ({
  type: "function",
  function: { name, parameters: { type: "object", properties: {} } },
});

/** The events of a turn in which the model called `name` itself, was refused, and gave up in text. */
const refusedCallOutput = (name: string, input: object) => {
  const reply = { content: "I couldn't read README.md.", tool_calls: [] };
  const say = (id: string, ...content: ReadonlyArray<object>) => ({
    type: "assistant",
    message: { id, role: "assistant", content },
  });
  const answer = (content: object) => ({
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", ...content }] },
  });
  return JSON.stringify([
    { type: "system", subtype: "init", tools: ["StructuredOutput"] },
    say("msg_1", { type: "text", text: "Reading it." }),
    say("msg_1", { type: "tool_use", id: "toolu_1", name, input }),
    answer({
      tool_use_id: "toolu_1",
      is_error: true,
      content: `<tool_use_error>Error: No such tool available: ${name}</tool_use_error>`,
    }),
    say("msg_2", { type: "tool_use", id: "toolu_2", name: "StructuredOutput", input: reply }),
    answer({ tool_use_id: "toolu_2", content: "Structured output provided successfully" }),
    { ...claudeReply, structured_output: reply, modelUsage: { "claude-opus-5-5": {} } },
  ]);
};

const eventsOf = (body: string) =>
  body
    .split("\n\n")
    .filter((event) => event.startsWith("data: "))
    .map((event) => event.slice("data: ".length));

/** Each process of a hanging run holds one connection here until it dies. */
async function listenForProcesses() {
  const server = NodeNet.createServer();
  const waiting: Array<(socket: NodeNet.Socket) => void> = [];
  const accepted: Array<NodeNet.Socket> = [];
  server.on("connection", (socket) => {
    socket.on("error", () => {});
    socket.resume();
    const give = waiting.shift();
    if (give) give(socket);
    else accepted.push(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const nextProcess = () => {
    const { promise, resolve } = Promise.withResolvers<NodeNet.Socket>();
    const socket = accepted.shift();
    if (socket) resolve(socket);
    else waiting.push(resolve);
    return promise;
  };
  return {
    port: (server.address() as NodeNet.AddressInfo).port,
    /** Settles once `count` more processes run; `ended` settles once they are all gone. */
    started: async (count: number) => {
      const sockets = await Promise.all(Array.from({ length: count }, nextProcess));
      const ended = Promise.all(
        sockets.map((socket) => new Promise((resolve) => socket.once("close", resolve))),
      );
      return { ended };
    },
    [Symbol.asyncDispose]: async () => void server.close(),
  };
}

describe("models", () => {
  it("lists the Claude models T3 shows and which of them can think", async () => {
    await using fixture = await startFixture();
    await fixture.saveSettings({
      providerInstances: {
        claudeAgent: { driver: "claudeAgent" },
        codex: { driver: "codex" },
      },
      providerModelPreferences: {
        claudeAgent: { hiddenModels: ["claude-sonnet-5-5"], modelOrder: [] },
      },
    });
    await fixture.saveProvider({
      instanceId: "codex",
      driver: "codex",
      models: [effortModel("gpt-6-luna", "medium")],
      continuation: undefined,
    });
    const listed = await fixture.listModels();
    const entry = { object: "model", created: 0, owned_by: "claudeAgent" };
    expect(await listed.json()).toEqual({
      object: "list",
      data: [
        { id: OPUS, ...entry, capabilities: { thinking: { supported: true } } },
        { id: HAIKU, ...entry, capabilities: { thinking: { supported: false } } },
      ],
    });
    expect(await errorOf(await fixture.complete({ model: "codex/gpt-6-luna" }))).toEqual({
      status: 404,
      code: "model_not_found",
      message: "model is not served: the gateway serves only Claude",
    });
    expect(await errorOf(await fixture.complete({ model: "claude-opus-5-5" }))).toMatchObject({
      status: 404,
      message: "model is not served: T3 does not list it",
    });
  });

  it.each<[string, Parameters<Awaited<ReturnType<typeof startFixture>>["saveSettings"]>]>([
    [
      "the model is hidden in T3",
      [
        {
          providerModelPreferences: {
            claudeAgent: { hiddenModels: ["claude-opus-5-5"], modelOrder: [] },
          },
        },
      ],
    ],
    ["the instance is disabled in T3", [{}, { enabled: false }]],
    ["T3 now runs another provider under this instance", [{}, { driver: "codex" }]],
    [
      "the instance sets EXAMPLE, which the gateway does not read",
      [
        {},
        {
          environment: [
            { name: "CLAUDE_CODE_ENABLE_TODO_TOOLS", value: "1", sensitive: false },
            { name: "EXAMPLE", value: "placeholder", sensitive: false },
          ],
        },
      ],
    ],
    [
      "the instance sets launch arguments, which could give the model tools",
      [{}, { config: { launchArgs: "--dangerously-skip-permissions" } }],
    ],
    ["the instance's binary path is relative", [{}, { config: { binaryPath: "./claude" } }]],
    [
      "T3 signs the instance in from another Claude home",
      [{}, { config: { homePath: "~/.claude-work" } }],
    ],
  ])("stops serving a model at the next request once %s", async (reason, settings) => {
    await using fixture = await startFixture();
    expect((await fixture.complete()).status).toBe(200);
    await fixture.saveSettings(...settings);
    expect(await errorOf(await fixture.complete())).toEqual({
      status: 404,
      code: "model_not_found",
      message: `model is not served: ${reason}`,
    });
  });

  it.each([
    { status: "error" },
    { installed: false },
    { enabled: false },
    { availability: "unavailable" },
    { auth: { status: "unauthenticated" } },
  ])("does not serve a provider whose state is %j", async (state) => {
    await using fixture = await startFixture();
    await fixture.saveProvider(state);
    expect(await (await fixture.listModels()).json()).toEqual({ object: "list", data: [] });
    expect((await fixture.complete()).status).toBe(404);
  });

  it("answers 503 while T3's settings cannot be read", async () => {
    await using fixture = await startFixture();
    await NodeFSP.rm(NodePath.join(fixture.home, ".t3/userdata/settings.json"));
    expect(await errorOf(await fixture.listModels())).toMatchObject({
      status: 503,
      code: "t3_state_unavailable",
    });
  });
});

describe("reasoning effort", () => {
  it.each(["low", "medium", "high", "xhigh", "max"])(
    "hands a requested %s to Claude Code",
    async (effort) => {
      await using fixture = await startFixture();
      expect((await fixture.complete({ reasoning_effort: effort })).status).toBe(200);
      expect(flagValue(fixture.readRun().argv, "--effort")).toBe(effort);
    },
  );

  it.each([
    { name: "Opus runs at xhigh", model: OPUS, effort: "xhigh" },
    { name: "another model runs at T3's default", model: SONNET, effort: "high" },
    { name: "a model without levels gets none", model: HAIKU, effort: undefined },
    {
      name: "a level picked in T3's default model wins over the model's own",
      model: SONNET,
      effort: "low",
      preferred: {
        instanceId: "claudeAgent",
        model: "claude-sonnet-5-5",
        options: [{ id: "effort", value: "low" }],
      },
    },
  ])("without a requested level, $name", async ({ model, effort, preferred }) => {
    await using fixture = await startFixture();
    if (preferred) await fixture.saveSettings({ defaultModelSelection: preferred });
    await fixture.answerAs(model.slice("claudeAgent/".length));
    expect((await fixture.complete({ model, reasoning_effort: null })).status).toBe(200);
    expect(flagValue(fixture.readRun().argv, "--effort")).toBe(effort);
  });

  it.each([
    [OPUS, "none", "reasoning_effort must be one of: low, medium, high, xhigh, max"],
    [OPUS, "minimal", "reasoning_effort must be one of: low, medium, high, xhigh, max"],
    [OPUS, "ultrathink", "reasoning_effort must be one of: low, medium, high, xhigh, max"],
    [HAIKU, "low", "reasoning_effort is not supported by this model"],
  ])("refuses %s at %s before anything runs", async (model, effort, message) => {
    await using fixture = await startFixture();
    const response = await fixture.complete({ model, reasoning_effort: effort });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        message,
        type: "unsupported_reasoning_effort",
        code: "unsupported_reasoning_effort",
        param: "reasoning_effort",
      },
    });
    expect(NodeFS.existsSync(NodePath.join(fixture.home, "run.json"))).toBe(false);
  });
});

describe("completions", () => {
  it("runs Claude Code as a model only, with no secret of the host and an empty folder", async () => {
    await using fixture = await startFixture();
    await using second = await startFixture({
      environment: {
        HOME: fixture.home,
        PATH: process.env.PATH,
        HTTPS_PROXY: "http://127.0.0.1:9",
        ANTHROPIC_API_KEY: "placeholder",
        CLAUDE_CODE_OAUTH_TOKEN: "placeholder",
        CLAUDE_CONFIG_DIR: "/elsewhere",
        RAKAZO_SECRET: "placeholder",
        NODE_OPTIONS: "--no-warnings",
      },
      readState: () => readSavedT3State(NodePath.join(fixture.home, ".t3")),
    });
    const prompt = "$(touch pwned) `id`; echo hi";
    const response = await second.complete({ messages: [{ role: "user", content: prompt }] });
    expect(response.status).toBe(200);
    const { argv, stdin, cwd, cwdEntries, environment } = fixture.readRun();
    for (const [flag, value] of [
      ["--model", "claude-opus-5-5"],
      ["--tools", ""],
      ["--setting-sources", ""],
      ["--permission-mode", "dontAsk"],
      ["--settings", '{"disableAllHooks":true}'],
    ] as const) {
      expect([flag, flagValue(argv, flag)]).toEqual([flag, value]);
    }
    expect(argv).toEqual(
      expect.arrayContaining([
        "--safe-mode",
        "--strict-mcp-config",
        "--disable-slash-commands",
        "--no-session-persistence",
      ]),
    );
    expect(argv.join(" ")).not.toMatch(/dangerously|--add-dir|--mcp-config|--fallback-model/);
    expect(JSON.parse(stdin)).toEqual({ messages: [{ role: "user", content: prompt }] });
    expect(Object.keys(environment).toSorted()).toEqual([
      "DISABLE_AUTOUPDATER",
      "HOME",
      "HTTPS_PROXY",
      "NO_COLOR",
      "PATH",
    ]);
    expect(cwdEntries).toEqual([]);
    expect(NodeFS.existsSync(cwd)).toBe(false);
  });

  it("serves an instance that turns on the to-do tools, without passing the variable on", async () => {
    await using fixture = await startFixture();
    await fixture.saveSettings(
      {},
      { environment: [{ name: "CLAUDE_CODE_ENABLE_TODO_TOOLS", value: "1", sensitive: false }] },
    );
    expect((await fixture.complete()).status).toBe(200);
    expect(fixture.readRun().environment).not.toHaveProperty("CLAUDE_CODE_ENABLE_TODO_TOOLS");
  });

  it("returns a tool call for Rakazo to run", async () => {
    await using fixture = await startFixture();
    await fixture.answerAs("claude-opus-5-5", {
      content: "",
      tool_calls: [{ name: "run_check", arguments_json: '{"name":"lint"}' }],
    });
    const response = await fixture.complete({ tools: [functionTool("run_check")] });
    expect(await response.json()).toMatchObject({
      object: "chat.completion",
      model: OPUS,
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: expect.stringMatching(/^call_/),
                type: "function",
                function: { name: "run_check", arguments: '{"name":"lint"}' },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 15, completion_tokens: 3, total_tokens: 18 },
    });
  });

  it("returns an offered tool the model called by its own name, not its text about the refusal", async () => {
    await using fixture = await startFixture();
    await fixture.setReply({
      stdout: refusedCallOutput("workspace_read_file", { path: "README.md" }),
    });
    const response = await fixture.complete({ tools: [functionTool("workspace_read_file")] });
    expect(await response.json()).toMatchObject({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: "Reading it.",
            tool_calls: [
              { function: { name: "workspace_read_file", arguments: '{"path":"README.md"}' } },
            ],
          },
        },
      ],
    });
    expect(fixture.readRun().argv).toContain("--verbose");
  });

  it("fails the turn when Claude Code refused a tool that was not offered", async () => {
    await using fixture = await startFixture();
    await fixture.setReply({ stdout: refusedCallOutput("Read", { file_path: "README.md" }) });
    for (const tools of [[functionTool("run_check")], []]) {
      expect(await errorOf(await fixture.complete({ tools }))).toMatchObject({
        status: 502,
        code: "provider_invalid_reply",
      });
    }
  });

  it("streams the role, text, tool call, finish, usage and end", async () => {
    await using fixture = await startFixture();
    await fixture.answerAs("claude-opus-5-5", {
      content: "Checking.",
      tool_calls: [{ name: "run_check", arguments_json: "{}" }],
    });
    const response = await fixture.complete({
      stream: true,
      stream_options: { include_usage: true },
      tools: [functionTool("run_check")],
    });
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    const events = eventsOf(await response.text());
    expect(events.pop()).toBe("[DONE]");
    const chunks = events.map((event) => JSON.parse(event));
    expect(chunks.map((chunk) => chunk.choices[0] ?? chunk.usage)).toMatchObject([
      { delta: { role: "assistant", content: "" }, finish_reason: null },
      { delta: { content: "Checking." }, finish_reason: null },
      {
        delta: { tool_calls: [{ index: 0, function: { name: "run_check", arguments: "{}" } }] },
        finish_reason: null,
      },
      { delta: {}, finish_reason: "tool_calls" },
      { prompt_tokens: 15, completion_tokens: 3, total_tokens: 18 },
    ]);
  });

  const call = (name: string, argumentsJson = "{}") => ({ name, arguments_json: argumentsJson });
  it.each([
    ["calls a tool that was not offered", { tool_calls: [call("delete_all")] }, {}],
    ["sends arguments that are not an object", { tool_calls: [call("run_check", "[]")] }, {}],
    ["skips a required call", { tool_calls: [] }, { tool_choice: "required" }],
    [
      "calls twice when one call is allowed",
      { tool_calls: [call("run_check"), call("run_check")] },
      { parallel_tool_calls: false },
    ],
  ])("fails the turn when the model %s", async (_case, output, body) => {
    await using fixture = await startFixture();
    await fixture.answerAs("claude-opus-5-5", { content: "", ...output });
    const response = await fixture.complete({ tools: [functionTool("run_check")], ...body });
    expect(await errorOf(response)).toMatchObject({ status: 502, code: "provider_invalid_reply" });
  });

  it("fails the turn when another model answered", async () => {
    await using fixture = await startFixture();
    await fixture.answerAs("claude-sonnet-5-5");
    expect(await errorOf(await fixture.complete())).toMatchObject({
      status: 502,
      code: "provider_model_mismatch",
    });
  });

  it("reports a failed CLI by a fixed message, also in the middle of a stream", async () => {
    await using fixture = await startFixture();
    await fixture.setReply({
      stderr: "Not logged in (account placeholder@example.com)",
      exitCode: 1,
    });
    const plain = await fixture.complete();
    expect(await errorOf(plain)).toEqual({
      status: 502,
      code: "provider_auth",
      message: "provider CLI is not signed in; sign in with that CLI's own login",
    });
    const events = eventsOf(await (await fixture.complete({ stream: true })).text());
    expect(events).toHaveLength(2);
    expect(JSON.parse(events[1]!)).toMatchObject({ error: { code: "provider_auth" } });
    expect(fixture.messages.join("\n")).not.toContain("example.com");
  });
});

describe("access", () => {
  const status = (url: string, headers: NodeHttp.OutgoingHttpHeaders, method = "GET") =>
    new Promise<number | undefined>((resolve, reject) => {
      NodeHttp.request(url, { method, headers }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
        .on("error", reject)
        .end();
    });

  it("needs the exact key and a loopback Host, and refuses browsers", async () => {
    await using fixture = await startFixture();
    const url = `${fixture.gateway.baseUrl}/models`;
    const authorization = `Bearer ${KEY}`;
    const { port } = new URL(url);
    expect(await status(url, { authorization })).toBe(200);
    expect(await status(url, { authorization, host: `localhost:${port}` })).toBe(200);
    expect(await status(url, {})).toBe(401);
    expect(await status(url, { authorization: `${authorization}x` })).toBe(401);
    expect(await status(url, { authorization, host: `rebound.example:${port}` })).toBe(403);
    expect(await status(url, { authorization, origin: "http://localhost:5733" })).toBe(403);
    expect(await status(url, { authorization, "sec-fetch-site": "same-site" })).toBe(403);
    expect(await status(url, { origin: "http://localhost:5733" }, "OPTIONS")).toBe(403);
    expect(fixture.messages.join("\n")).not.toContain(KEY);
  });

  it("refuses a body that is too large or is not JSON", async () => {
    await using fixture = await startFixture();
    const url = `${fixture.gateway.baseUrl}/chat/completions`;
    const authorization = `Bearer ${KEY}`;
    const json = { authorization, "content-type": "application/json" };
    expect(await status(url, { ...json, "content-length": 9 * 1024 * 1024 }, "POST")).toBe(413);
    expect(await status(url, { authorization, "content-type": "text/plain" }, "POST")).toBe(415);
    expect(await status(url, json, "POST")).toBe(400);
  });
});

describe("lifecycle", () => {
  it("ends the CLI and its children when the client leaves", async () => {
    await using processes = await listenForProcesses();
    await using fixture = await startFixture();
    await fixture.setReply({ hangOnPort: processes.port });
    const client = new AbortController();
    const response = await fixture.complete({ stream: true }, { signal: client.signal });
    expect(response.status).toBe(200);
    const { ended } = await processes.started(2);
    client.abort();
    await ended;
  });

  it("ends a run that takes too long", async () => {
    await using processes = await listenForProcesses();
    await using fixture = await startFixture({ runTimeoutMs: 1 });
    await fixture.setReply({ hangOnPort: processes.port });
    expect(await errorOf(await fixture.complete())).toMatchObject({
      status: 504,
      code: "provider_timeout",
    });
  });

  it("limits runs, and on close ends them all and frees the port for the next start", async () => {
    await using processes = await listenForProcesses();
    await using fixture = await startFixture();
    await fixture.setReply({ hangOnPort: processes.port });
    const running = [1, 2, 3, 4].map(() => fixture.complete());
    const { ended } = await processes.started(8);
    expect(await errorOf(await fixture.complete())).toMatchObject({ status: 429, code: "busy" });
    const closed = fixture.gateway.close();
    const port = Number(new URL(fixture.gateway.baseUrl).port);
    const next = await fixture.start({ port });
    await Promise.all([closed, ended]);
    for (const response of await Promise.all(running)) {
      expect(await errorOf(response)).toMatchObject({ status: 503, code: "gateway_stopped" });
    }
    expect(NodeFS.existsSync(fixture.readRun().cwd)).toBe(false);
    expect((await fixture.listModels()).status).toBe(200);
    await next.close();
  });

  it("does not start on a port that is in use", async () => {
    await using fixture = await startFixture();
    const port = Number(new URL(fixture.gateway.baseUrl).port);
    await expect(fixture.start({ port })).rejects.toThrow(
      `127.0.0.1:${port} is in use; stop the process that holds it, then restart this one`,
    );
    expect((await fixture.listModels()).status).toBe(200);
  });

  it.each<[string, (path: string) => Promise<unknown>]>([
    ["cannot be opened (ENOENT)", (path) => NodeFSP.rm(path)],
    ["must be mode 0600", (path) => NodeFSP.chmod(path, 0o640)],
    [
      "must hold 32 to 512 printable characters without spaces",
      (path) => NodeFSP.writeFile(path, "short"),
    ],
    [
      "cannot be opened (ELOOP)",
      async (path) => {
        await NodeFSP.rename(path, `${path}.real`);
        await NodeFSP.symlink(`${path}.real`, path);
      },
    ],
  ])("does not start when the key %s", async (problem, damage) => {
    await using fixture = await startFixture();
    await damage(fixture.keyPath);
    await expect(fixture.start()).rejects.toThrow(
      `the key at ~/.local/state/rakazo/t3-model-key ${problem}`,
    );
  });
});
