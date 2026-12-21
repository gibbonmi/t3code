import { type LiveT3, t3ModelId } from "@t3tools/client-runtime/rakazo";
import type { ServerProvider } from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { getAppModelOptionsForInstance } from "../modelSelection";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  type ProviderInstanceEntry,
} from "../providerInstances";

function readyAndSignedIn(entry: ProviderInstanceEntry) {
  return (
    entry.enabled &&
    entry.isAvailable &&
    entry.installed &&
    entry.status === "ready" &&
    entry.snapshot.auth.status !== "unauthenticated"
  );
}

/**
 * Each model this T3 runs now, under the id its companion serves to Rakazo, and every instance it
 * has. Only a ready, signed-in instance this machine enables counts, without its hidden models or
 * the models of a backend that is down.
 */
export function liveT3Models(
  providers: ReadonlyArray<ServerProvider>,
  settings: UnifiedSettings,
): LiveT3 {
  const entries = applyProviderInstanceSettings(
    deriveProviderInstanceEntries(providers),
    settings,
    null,
  );
  return {
    instanceIds: entries.map((entry) => entry.instanceId),
    models: entries.filter(readyAndSignedIn).flatMap((entry) => {
      const down = new Set(
        entry.snapshot.subProviders?.flatMap((backend) =>
          backend.unavailableReason === undefined ? [] : [backend.name],
        ),
      );
      return getAppModelOptionsForInstance(settings, entry).flatMap((option) =>
        option.isUnavailable || (option.subProvider && down.has(option.subProvider))
          ? []
          : [
              {
                modelId: t3ModelId(entry.instanceId, option.slug),
                label: `${option.name} · ${entry.displayName}`,
              },
            ],
      );
    }),
  };
}
