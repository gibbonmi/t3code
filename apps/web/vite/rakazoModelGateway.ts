// oxlint-disable effecttsgo/node-builtin-import -- Vite's lifecycle hooks run outside the Effect runtime.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ModelGatewayOptions } from "@t3tools/shared/rakazoModelGateway";
import type { Plugin } from "vite-plus";

/**
 * Serves T3's Claude models to a local Rakazo while this dev server listens, for a desktop app whose
 * installed backend has no gateway. Models and settings come from the files that backend saves.
 */
export function rakazoModelGatewayPlugin({
  environment = process.env,
  port,
}: Pick<ModelGatewayOptions, "environment" | "port"> = {}): Plugin {
  return {
    name: "rakazo-model-gateway",
    apply: "serve",
    configureServer({ httpServer, config: { logger } }) {
      const log = {
        info: (message: string) => logger.info(`Rakazo model gateway: ${message}`),
        warn: (message: string) => logger.warn(`Rakazo model gateway: ${message}`),
      };
      const start = async () => {
        const { readSavedT3State, startModelGateway } =
          await import("@t3tools/shared/rakazoModelGateway");
        const t3Home =
          environment.T3CODE_HOME || NodePath.join(environment.HOME || NodeOS.homedir(), ".t3");
        return startModelGateway({
          readState: () => readSavedT3State(t3Home),
          log,
          environment,
          ...(port === undefined ? {} : { port }),
        });
      };
      // On a restart, Vite prepares the next server before it closes this one and frees the port.
      httpServer?.once("listening", () => {
        const gateway = start().catch((error: unknown) => {
          log.warn(`off, ${error instanceof Error ? error.message : "unknown error"}`);
        });
        httpServer.once("close", () => void gateway.then((started) => started?.close()));
      });
    },
  };
}
