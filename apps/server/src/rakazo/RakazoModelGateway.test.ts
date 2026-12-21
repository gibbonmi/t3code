// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch-in-effect -- The gateway is a real loopback listener with its key in a real file.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ServerProvider } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Net from "@t3tools/shared/Net";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerActivation from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as RakazoModelGateway from "./RakazoModelGateway.ts";

const KEY = "test-gateway-key-0123456789abcdef0123456789";

const claude = Schema.decodeSync(ServerProvider)({
  instanceId: "claudeAgent",
  driver: "claudeAgent",
  enabled: true,
  installed: true,
  version: "2.1.352",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-04-10T00:00:00.000Z",
  models: [{ slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: {} }],
});

const makeHome = Effect.gen(function* () {
  const { path: home } = yield* Effect.acquireRelease(
    Effect.promise(() =>
      NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "t3-server-gateway-")),
    ),
    (temp) => Effect.promise(() => temp.remove()),
  );
  const folder = NodePath.join(home, ".local/state/rakazo");
  yield* Effect.promise(async () => {
    await NodeFSP.mkdir(folder, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(folder, "t3-model-key"), KEY, { mode: 0o600 });
  });
  return home;
});

/** Starts the layer as the server does, with what it logs as the only sign of its progress. */
const startServer = Effect.fn("startServer")(function* (input: {
  readonly environment: NodeJS.ProcessEnv;
  readonly port: number;
  readonly activation?: Effect.Effect<void>;
}) {
  const messages = yield* Queue.unbounded<string>();
  const providers = yield* Ref.make<ReadonlyArray<ServerProvider>>([claude]);
  const scope = yield* Scope.make();
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
  const logger = Logger.make(({ message }) => void Queue.offerUnsafe(messages, String(message)));
  yield* Layer.buildWithScope(
    RakazoModelGateway.makeLayer({ port: input.port }).pipe(
      Layer.provide([
        Layer.effect(
          ProviderRegistry.ProviderRegistry,
          Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
            ...registry,
            getProviders: Ref.get(providers),
          })),
        ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
        ServerSettings.layerTest(),
        Layer.succeed(HostProcess.Environment, input.environment),
        Layer.succeed(ServerActivation.ServerActivation, input.activation),
        Logger.layer([logger]),
      ]),
    ),
    scope,
  );
  return { messages, providers, stop: Scope.close(scope, Exit.void) };
});

const listModels = (port: number) =>
  Effect.promise(async () => {
    const response = await fetch(`http://127.0.0.1:${port}/v1/models`, {
      headers: { authorization: `Bearer ${KEY}` },
    });
    const { data } = (await response.json()) as { data: ReadonlyArray<{ id: string }> };
    return data.map(({ id }) => id);
  });

describe("RakazoModelGateway", () => {
  it.live("serves this server's models from activation until shutdown", () =>
    Effect.gen(function* () {
      const net = yield* Net.NetService;
      const port = yield* net.reserveLoopbackPort();
      const environment = { HOME: yield* makeHome, RAKAZO_MODEL_GATEWAY: "1" };
      const activation = yield* Deferred.make<void>();
      const first = yield* startServer({
        environment,
        port,
        activation: Deferred.await(activation),
      });
      assert.isTrue(yield* net.canListenOnHost(port, "127.0.0.1"));
      yield* Deferred.succeed(activation, undefined);
      const ready = `Rakazo model gateway: ready at http://127.0.0.1:${port}/v1`;
      assert.strictEqual(yield* Queue.take(first.messages), ready);
      assert.deepStrictEqual(yield* listModels(port), ["claudeAgent/claude-opus-5-5"]);
      yield* Ref.set(first.providers, [{ ...claude, status: "error" }]);
      assert.deepStrictEqual(yield* listModels(port), []);

      const second = yield* startServer({ environment, port });
      assert.strictEqual(
        yield* Queue.take(second.messages),
        `Rakazo model gateway: off, 127.0.0.1:${port} is in use; stop the process that holds it, then restart this one`,
      );

      yield* first.stop;
      const next = yield* startServer({ environment, port });
      assert.strictEqual(yield* Queue.take(next.messages), ready);
    }).pipe(Effect.provide(Net.layer)),
  );

  it.live("stays off unless the launcher asks for it", () =>
    Effect.gen(function* () {
      const net = yield* Net.NetService;
      const port = yield* net.reserveLoopbackPort();
      const server = yield* startServer({ environment: { HOME: yield* makeHome }, port });
      yield* server.stop;
      assert.isTrue(yield* net.canListenOnHost(port, "127.0.0.1"));
      assert.strictEqual(yield* Queue.size(server.messages), 0);
    }).pipe(Effect.provide(Net.layer)),
  );
});
