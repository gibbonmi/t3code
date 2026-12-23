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

it("passes on a model-only task update and a computer's status, each only in a named workspace", async () => {
  const received: Array<{ path: string | undefined; space: unknown; body: unknown }> = [];
  const api = NodeHttp.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      received.push({
        path: req.url,
        space: req.headers["x-rakazo-space-id"],
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      });
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  await using temp = await NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "t3-relay-"));
  const relay = await createServer({
    configFile: false,
    root: temp.path,
    logLevel: "silent",
    plugins: [
      rakazoDesktopPlugin(`http://127.0.0.1:${(api.address() as NodeNet.AddressInfo).port}`),
    ],
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", port: 0, watch: null },
  });
  try {
    await relay.listen();
    const origin = relay.resolvedUrls!.local[0]!;
    const send = async (path: string, body: unknown, space = "home") => {
      const response = await fetch(new URL("/__rakazo" + path, origin), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(space ? { "X-Rakazo-Space-Id": space } : {}),
        },
        body: JSON.stringify(body),
      });
      return response.status;
    };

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
    // A computer's status says whether it is broken. Repairing it stays in Rakazo.
    const bot = { json: { botId: "bot" } };
    expect(await send("/rpc/computer/status", bot, "")).toBe(403);
    expect(await send("/rpc/computer/recover", bot)).toBe(403);
    expect(received).toEqual([]);
    expect(await send("/rpc/computer/status", bot)).toBe(200);
    expect(received).toEqual([{ path: "/rpc/computer/status", space: "home", body: bot }]);
  } finally {
    await relay.close();
    api.close();
  }
});
