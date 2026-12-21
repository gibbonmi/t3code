// oxlint-disable effecttsgo/node-builtin-import -- Vite's Node side runs this outside the Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { ServerProvider, ServerSettings } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { fromLenientJson } from "../schemaJson.ts";
import type { T3State } from "./models.ts";

// Only what the gateway reads: a value the server migrates on load elsewhere in the file must not
// stop it.
const decodeSettings = Schema.decodeUnknownPromise(
  fromLenientJson(
    Schema.Struct({
      providerInstances: ServerSettings.fields.providerInstances,
      providerModelPreferences: ServerSettings.fields.providerModelPreferences,
      defaultModelSelection: ServerSettings.fields.defaultModelSelection,
    }),
  ),
);
const decodeProvider = Schema.decodeUnknownPromise(Schema.fromJsonString(ServerProvider));

const DEFAULT_CLAUDE_INSTANCE = "claudeAgent";

/**
 * T3's state as its server last saved it, for a host that is not that server. The server saves a
 * provider's status each time it changes, and never on a schedule, so the files have no age limit.
 */
export async function readSavedT3State(t3Home: string): Promise<T3State> {
  const settings = await decodeSettings(
    await NodeFSP.readFile(NodePath.join(t3Home, "userdata", "settings.json"), "utf8"),
  );
  const instanceIds = new Set([
    DEFAULT_CLAUDE_INSTANCE,
    ...Object.keys(settings.providerInstances),
  ]);
  const providers = await Promise.all(
    [...instanceIds].map(async (instanceId) => {
      try {
        const provider = await decodeProvider(
          await NodeFSP.readFile(NodePath.join(t3Home, "caches", `${instanceId}.json`), "utf8"),
        );
        return provider.instanceId === instanceId ? [provider] : [];
      } catch {
        // T3 has not checked this instance, or a newer T3 did. Neither says it is ready.
        return [];
      }
    }),
  );
  return { settings, providers: providers.flat() };
}
