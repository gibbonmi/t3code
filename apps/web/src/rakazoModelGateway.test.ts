// oxlint-disable effecttsgo/node-builtin-import -- Run the real gateway inside a real Vite server with an isolated T3 home.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { createLogger, createServer } from "vite-plus";
import { expect, it } from "vite-plus/test";

import { rakazoModelGatewayPlugin } from "../vite/rakazoModelGateway";

const KEY = "test-gateway-key-0123456789abcdef0123456789";
const claude = {
  instanceId: "claudeAgent",
  driver: "claudeAgent",
  enabled: true,
  installed: true,
  version: "2.1.352",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-04-10T00:00:00.000Z",
  models: [{ slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: {} }],
};

async function freePort() {
  const probe = NodeNet.createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as NodeNet.AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

it("serves T3's saved models while Vite listens, across a restart, and frees the port", async () => {
  await using temp = await NodeFSP.mkdtempDisposable(
    NodePath.join(NodeOS.tmpdir(), "t3-vite-gateway-"),
  );
  const home = temp.path;
  const files = {
    ".local/state/rakazo/t3-model-key": KEY,
    ".t3/userdata/settings.json": "{}",
    ".t3/caches/claudeAgent.json": JSON.stringify(claude),
    "web/index.html": "",
  };
  for (const [name, content] of Object.entries(files)) {
    const path = NodePath.join(home, name);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, content, { mode: 0o600 });
  }
  const port = await freePort();
  let nextMessage = Promise.withResolvers<string>();
  const onMessage = (message: string) => {
    if (message.startsWith("Rakazo model gateway: ")) nextMessage.resolve(message);
  };
  const customLogger = { ...createLogger("silent"), info: onMessage, warn: onMessage };
  const server = await createServer({
    configFile: false,
    root: NodePath.join(home, "web"),
    customLogger,
    plugins: [rakazoModelGatewayPlugin({ environment: { HOME: home }, port })],
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", port: 0, watch: null },
  });
  const url = `http://127.0.0.1:${port}/v1/models`;
  const listModels = async () => {
    const response = await fetch(url, { headers: { authorization: `Bearer ${KEY}` } });
    const { data } = (await response.json()) as { data: ReadonlyArray<{ id: string }> };
    return data.map(({ id }) => id);
  };
  const ready = `Rakazo model gateway: ready at http://127.0.0.1:${port}/v1`;
  try {
    await expect(fetch(url)).rejects.toThrow();
    await server.listen();
    expect(await nextMessage.promise).toBe(ready);
    expect(await listModels()).toEqual(["claudeAgent/claude-opus-5-5"]);
    nextMessage = Promise.withResolvers();
    await server.restart();
    expect(await nextMessage.promise).toBe(ready);
    expect(await listModels()).toEqual(["claudeAgent/claude-opus-5-5"]);
  } finally {
    await server.close();
  }
  await expect(fetch(url)).rejects.toThrow();
});
