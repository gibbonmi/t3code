import * as HostProcess from "@t3tools/shared/HostProcess";
import { startModelGateway } from "@t3tools/shared/rakazoModelGateway";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerActivation from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";

class ModelGatewayStartError extends Schema.TaggedError<ModelGatewayStartError>()(
  "ModelGatewayStartError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    const reason = this.cause instanceof Error ? this.cause.message : "unknown error";
    return `Rakazo model gateway: off, ${reason}`;
  }
}

/** Serves this server's Claude models to a local Rakazo when `RAKAZO_MODEL_GATEWAY` is `1`. */
export const makeLayer = (options: { readonly port?: number } = {}) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const environment = yield* HostProcess.Environment;
      if (environment.RAKAZO_MODEL_GATEWAY !== "1") return;
      const { getProviders } = yield* ProviderRegistry.ProviderRegistry;
      const { getSettings } = yield* ServerSettings.ServerSettingsService;
      const context = yield* Effect.context<never>();
      const runPromise = Effect.runPromiseWith(context);
      const runFork = Effect.runForkWith(context);
      const log = {
        info: (message: string) => void runFork(Effect.logInfo(`Rakazo model gateway: ${message}`)),
        warn: (message: string) =>
          void runFork(Effect.logWarning(`Rakazo model gateway: ${message}`)),
      };
      // Parked, so a standby server leaves the fixed port to the one it replaces.
      yield* ServerActivation.forkParked(
        Effect.acquireRelease(
          Effect.tryPromise({
            try: () =>
              startModelGateway({
                ...options,
                environment,
                log,
                readState: () =>
                  runPromise(Effect.all({ providers: getProviders, settings: getSettings })),
              }),
            catch: (cause) => new ModelGatewayStartError({ cause }),
          }),
          (gateway) => Effect.promise(gateway.close),
        ).pipe(Effect.catch(({ message }) => Effect.logWarning(message))),
      );
    }),
  );

export const layer = makeLayer();
