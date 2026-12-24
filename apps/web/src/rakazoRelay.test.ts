// oxlint-disable effecttsgo/node-builtin-import -- Run the real relay middleware against a loopback API.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { createServer } from "vite-plus";
import { expect, it } from "vite-plus/test";

import { rakazoDesktopPlugin } from "../vite/rakazo";

const updatePath = "/rpc/devWorkspace/tasks/update";
const opus = {
  taskId: "task",
  modelProvider: "openai-compatible",
  modelId: "claudeAgent/claude-opus-5-5",
  thinkingLevel: "xhigh",
};
const followBot = { taskId: "task", modelProvider: null, modelId: null, thinkingLevel: null };

type Received = Array<{ path: string | undefined; space: unknown; body: unknown }>;
type Send = (path: string, body: unknown, space?: string) => Promise<number>;
const signInPath = "/api/auth/sign-in/email";

async function startRakazo() {
  const received: Received = [];
  const authorizations: Array<string | undefined> = [];
  const api = NodeHttp.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      received.push({ path: req.url, space: req.headers["x-rakazo-space-id"], body });
      authorizations.push(req.headers.authorization);
      const signedIn = { token: `${body.email}-token`, user: { email: body.email } };
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(req.url === signInPath ? signedIn : {}));
    });
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(api.address() as NodeNet.AddressInfo).port}`,
    received,
    authorizations,
    [Symbol.asyncDispose]: async () => void api.close(),
  };
}

async function startRelay(
  api: string,
  root: string,
  environment: { HOME: string; T3CODE_HOME?: string },
) {
  const relay = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [rakazoDesktopPlugin(api, environment)],
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", port: 0, watch: null },
  });
  await relay.listen();
  const origin = relay.resolvedUrls!.local[0]!;
  const post = (path: string, body: unknown, handle?: string, space?: string) =>
    fetch(new URL("/__rakazo" + path, origin), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(handle ? { Authorization: `Bearer ${handle}` } : {}),
        ...(space ? { "X-Rakazo-Space-Id": space } : {}),
      },
      body: JSON.stringify(body),
    });
  return {
    origin,
    post,
    async signIn(email: string) {
      const reply = await (await post(signInPath, { email })).text();
      expect(reply).not.toContain(`${email}-token`);
      return (JSON.parse(reply) as { handle: string }).handle;
    },
    /** The status of a read that Rakazo would answer. */
    read: async (handle: string) => (await post("/rpc/spaces/list", { json: {} }, handle)).status,
    async ask(path: "/session/resume" | "/session/save", handle: string): Promise<unknown> {
      const response = await post(path, {}, handle);
      return response.ok ? response.json() : response.status;
    },
    [Symbol.asyncDispose]: () => relay.close(),
  };
}

const temporaryFolder = () =>
  NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "t3-relay-"));

async function withRelay(use: (send: Send, received: Received) => Promise<void>) {
  await using temp = await temporaryFolder();
  await using rakazo = await startRakazo();
  await using relay = await startRelay(rakazo.origin, temp.path, { HOME: temp.path });
  const handle = await relay.signIn("person@example.com");
  rakazo.received.length = 0;
  await use(
    async (path, body, space = "home") => (await relay.post(path, body, handle, space)).status,
    rakazo.received,
  );
}

it("keeps a saved sign-in through a restart, only for its own Rakazo, until sign-out", async () => {
  await using temp = await temporaryFolder();
  await using rakazo = await startRakazo();
  await using otherRakazo = await startRakazo();
  const t3Home = NodePath.join(temp.path, ".t3");
  // T3's own home named outright still means its dev state, not the installed app's.
  const start = (api = rakazo.origin) =>
    startRelay(api, temp.path, { HOME: temp.path, T3CODE_HOME: t3Home });
  const secrets = NodePath.join(t3Home, "dev", "secrets");
  const secret = NodePath.join(secrets, "rakazo-session.bin");

  let handle: string;
  {
    await using relay = await start();
    handle = await relay.signIn("person");
    expect(await relay.ask("/session/resume", handle)).toMatchObject({ saved: false });
    expect(await relay.ask("/session/save", handle)).toEqual({ saved: true });
    expect((await NodeFSP.stat(secret)).mode & 0o777).toBe(0o600);
    expect(await NodeFSP.readFile(secret, "utf8")).not.toContain(handle);
    await NodeFSP.writeFile(NodePath.join(t3Home, "dev", "served.txt"), "");
    const served = async (path: string) => (await fetch(new URL(path, relay.origin))).status;
    expect(await served("/.t3/dev/served.txt")).toBe(200);
    for (const path of ["/.t3/dev/secrets/rakazo-session.bin", `/@fs${secret}`])
      for (const query of ["", "?raw", "?url", "?import&raw"])
        expect([path, query, await served(path + query)]).toEqual([path, query, 403]);
  }

  {
    await using other = await start(otherRakazo.origin);
    expect(await other.ask("/session/resume", handle)).toBe(401);
    expect(await other.read(handle)).toBe(401);
    expect(otherRakazo.received).toEqual([]);
  }

  {
    await using relay = await start();
    expect(await relay.ask("/session/resume", handle)).toEqual({
      handle,
      email: "person",
      saved: true,
    });
    expect(await relay.read(handle)).toBe(200);
    expect(rakazo.authorizations.at(-1)).toBe("Bearer person-token");
    const before = rakazo.received.length;
    for (const unknown of ["unknown", "person-token"]) {
      expect(await relay.ask("/session/resume", unknown)).toBe(401);
      expect(await relay.ask("/session/save", unknown)).toBe(401);
      expect(await relay.read(unknown)).toBe(401);
    }
    expect(rakazo.received).toHaveLength(before);
    expect((await relay.post("/api/auth/sign-out", {}, handle)).status).toBe(200);
    expect(rakazo.received.at(-1)?.path).toBe("/api/auth/sign-out");
    expect(rakazo.authorizations.at(-1)).toBe("Bearer person-token");
    expect(await relay.read(handle)).toBe(401);
    expect(await relay.ask("/session/save", handle)).toBe(401);
    expect(await NodeFSP.readdir(secrets)).toEqual([]);
  }

  await using relay = await start();
  expect(await relay.ask("/session/resume", handle)).toBe(401);
});

it("saves a sign-in once the secret store works again, and only a newer one replaces it", async () => {
  await using temp = await temporaryFolder();
  await using rakazo = await startRakazo();
  const t3Home = NodePath.join(temp.path, "lab");
  const start = () =>
    startRelay(rakazo.origin, temp.path, { HOME: temp.path, T3CODE_HOME: t3Home });
  await NodeFSP.writeFile(t3Home, "not a folder");

  let older: string;
  let newer: string;
  {
    await using relay = await start();
    older = await relay.signIn("older");
    expect(await relay.ask("/session/save", older)).toEqual({ saved: false });
    expect(await relay.read(older)).toBe(200);
    await NodeFSP.rm(t3Home);
    expect(await relay.ask("/session/save", older)).toEqual({ saved: true });
    newer = await relay.signIn("newer");
    expect(await relay.ask("/session/save", newer)).toEqual({ saved: true });
    // Another window can still use the older sign-in, and ends only that one.
    expect(await relay.ask("/session/resume", older)).toMatchObject({ saved: false });
    expect(await relay.read(older)).toBe(200);
    expect(rakazo.authorizations.at(-1)).toBe("Bearer older-token");
    expect((await relay.post("/api/auth/sign-out", {}, older)).status).toBe(200);
  }

  {
    await using relay = await start();
    expect(await relay.ask("/session/resume", older)).toBe(401);
    expect(await relay.ask("/session/resume", newer)).toMatchObject({
      email: "newer",
      saved: true,
    });
  }
  expect(await NodeFSP.readdir(NodePath.join(t3Home, "userdata", "secrets"))).toEqual([
    "rakazo-session.bin",
  ]);

  // Reads of the saved session that are under way don't bring it back after its sign-out.
  await using relay = await start();
  const resume = () => relay.ask("/session/resume", newer);
  const resumes = () => Array.from({ length: 6 }, resume);
  await Promise.all([...resumes(), relay.post("/api/auth/sign-out", {}, newer), ...resumes()]);
  expect(await resume()).toBe(401);
});

it("passes on a model-only task update, a computer's status and each task action, only in a named workspace", async () => {
  await withRelay(async (send, received) => {
    for (const input of [opus, { ...opus, thinkingLevel: null }, followBot])
      expect(await send(updatePath, { json: input })).toBe(200);
    expect(received).toEqual(
      [opus, { ...opus, thinkingLevel: null }, followBot].map((input) => ({
        path: updatePath,
        space: "home",
        body: { json: input },
      })),
    );
    received.length = 0;

    const refused: ReadonlyArray<Record<string, unknown>> = [
      // Rakazo's update can also rename a task or move it to another bot.
      { ...opus, title: "Renamed" },
      { ...opus, botId: "other" },
      { taskId: "task", title: "Renamed" },
      { ...opus, taskId: " " },
      { ...opus, modelProvider: "anthropic" },
      { ...opus, modelId: "claude-opus-5-5" },
      { ...opus, modelId: "claudeAgent/claude opus" },
      { ...opus, modelId: "claudeAgent/" + "x".repeat(160) },
      { ...opus, modelId: null },
      { ...opus, thinkingLevel: "ultrathink" },
      { ...followBot, thinkingLevel: "high" },
    ];
    for (const input of refused)
      expect([input, await send(updatePath, { json: input })]).toEqual([input, 403]);
    expect(await send(updatePath, { json: opus, meta: [] })).toBe(403);
    expect(await send(updatePath, { json: opus }, "")).toBe(403);
    // A model pick is no way to send a chat message.
    expect(await send("/rpc/threads/send", { json: opus })).toBe(403);
    const bot = { json: { botId: "bot" } };
    expect(await send("/rpc/computer/status", bot, "")).toBe(403);
    expect(await send("/rpc/computer/recover", bot)).toBe(403);
    expect(received).toEqual([]);
    // A stop or a retry that names no single task would reach a whole chat.
    const everywhere = { json: { botId: "bot", runId: "run" } };
    expect(await send("/rpc/threads/stop", everywhere)).toBe(403);
    expect(await send("/rpc/threads/retry", everywhere)).toBe(403);
    const change = { taskId: "task", candidateId: "change", operationKey: "key" };
    const stop = { devTaskId: "task" };
    const recover = { taskId: "task", action: "reset_to_base", operationKey: "key" };
    const acceptedAt = "2026-12-20T00:00:00.000Z";
    const stateSeen: ReadonlyArray<readonly [string, unknown]> = [
      ["/rpc/threads/stop", { ...stop, expectedRunId: 7 }],
      ["/rpc/threads/stop", { ...stop, expectedVersion: 3 }],
      ["/rpc/devWorkspace/workspace/recover", { ...recover, expectedVersion: "3" }],
      ["/rpc/devWorkspace/workspace/recover", { ...recover, expectedRunId: "run" }],
      ["/rpc/devWorkspace/candidates/undoAccept", { ...change, expectedAcceptedAt: 3 }],
      ["/rpc/devWorkspace/candidates/undoAccept", { ...change, expectedVersion: 3 }],
    ];
    for (const [path, input] of stateSeen)
      expect([path, input, await send(path, { json: input })]).toEqual([path, input, 403]);
    const taskActions: ReadonlyArray<readonly [string, unknown]> = [
      ["/rpc/threads/stop", { json: stop }],
      ["/rpc/threads/stop", { json: { ...stop, expectedRunId: "run" } }],
      ["/rpc/threads/retry", { json: { devTaskId: "task", runId: "run" } }],
      ["/rpc/devWorkspace/workspace/recover", { json: { ...recover, expectedVersion: 3 } }],
      ["/rpc/devWorkspace/checks/run", { json: { ...change, checkName: "unit" } }],
      [
        "/rpc/devWorkspace/candidates/undoAccept",
        { json: { ...change, expectedAcceptedAt: acceptedAt } },
      ],
      [
        "/rpc/devWorkspace/candidates/undoAccept",
        { json: { ...change, expectedAcceptedAt: null } },
      ],
    ];
    for (const [path, body] of taskActions)
      expect([path, await send(path, body, "")]).toEqual([path, 403]);
    expect(received).toEqual([]);
    for (const [path, body] of taskActions)
      expect([path, await send(path, body)]).toEqual([path, 200]);
    expect(received).toEqual(taskActions.map(([path, body]) => ({ path, space: "home", body })));
    received.length = 0;
    expect(await send("/rpc/computer/status", bot)).toBe(200);
    expect(received).toEqual([{ path: "/rpc/computer/status", space: "home", body: bot }]);
  });
});

it("passes on what a person says and answers in one task's own chat, and nothing for any other thread", async () => {
  await withRelay(async (send, received) => {
    const chat = { devTaskId: "task", expectedThreadId: "thread" };
    const message = {
      ...chat,
      text: "Keep the seconds.",
      clientNonce: "t3:0b0f6a52-9f0e-4a53-8f0e-1f7f0a4f3c11",
    };
    const answer = { ...chat, runId: "run", messageId: "question", answer: "choice-2" };
    const form = { devTaskId: "task", messageId: "form", action: "accept", values: { size: 2 } };
    const older = { devTaskId: "task", before: 12 };
    const passed: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ["/rpc/threads/send", message],
      ["/rpc/threads/send", { ...message, text: "é".repeat(100_000) }],
      ["/rpc/threads/answer", answer],
      ["/rpc/threads/answerToolQuestion", form],
      ["/rpc/threads/messages", older],
    ];
    for (const [path, input] of passed) expect(await send(path, { json: input })).toBe(200);
    expect(received).toEqual(
      passed.map(([path, input]) => ({ path, space: "home", body: { json: input } })),
    );
    received.length = 0;

    for (const [path, input] of passed) {
      const { devTaskId: _, ...elsewhere } = input;
      const refused = [
        elsewhere,
        { ...elsewhere, botId: "bot" },
        { ...elsewhere, groupId: "group" },
        { ...input, botId: "bot" },
        { ...input, sideThreadId: "side" },
        { ...input, devTaskId: " " },
      ];
      for (const other of refused) expect(await send(path, { json: other })).toBe(403);
      expect(await send(path, { json: input }, "")).toBe(403);
    }
    // Rakazo reads this key as a plan's approval, so it carries no other words.
    const goAhead = { ...message, clientNonce: "continue:approve:v1:g1:write" };
    expect(await send("/rpc/threads/send", { json: goAhead })).toBe(403);
    const password = { ...answer, answer: "", fields: [{ label: "Password", value: "secret" }] };
    expect(await send("/rpc/threads/answer", { json: password })).toBe(403);
    expect(received).toEqual([]);
  });
});
