// oxlint-disable effecttsgo/node-builtin-import -- Vite's Node side runs this outside the Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  ClaudeSettings,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { getProviderOptionCurrentValue, getProviderOptionDescriptors } from "../model.ts";

/** What `claude --effort` accepts, which is also every `reasoning_effort` a request may name. */
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number];

/** The part of T3's state that decides which models run. Read again for every request. */
export interface T3State {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<
    ServerSettings,
    "providerInstances" | "providerModelPreferences" | "defaultModelSelection"
  >;
}

export interface GatewayModel {
  /** `<instanceId>/<slug>`, the id T3's Rakazo picker matches on. */
  readonly id: string;
  readonly instanceId: string;
  readonly slug: string;
  readonly efforts: ReadonlyArray<ClaudeEffort>;
  /** Used when a request names no effort; absent leaves the choice to Claude Code. */
  readonly defaultEffort: ClaudeEffort | undefined;
  readonly binary: string;
  readonly configDirectory: string | undefined;
}

export interface GatewayModels {
  readonly served: ReadonlyMap<string, GatewayModel>;
  /** Why T3 lists a model that the gateway does not serve, by the same ids. */
  readonly refused: ReadonlyMap<string, string>;
}

// Claude Code reports the model it ran by its full id, so an alias or a third-party name could
// never be confirmed.
const CLAUDE_MODEL_ID = /^claude-[A-Za-z0-9._:[\]-]{1,120}$/;
const OPUS_MODEL_ID = /^claude-opus-/;

/** Cannot change the account, endpoint, model or tools of a run. The gateway passes none of them. */
const HARMLESS_VARIABLES: ReadonlySet<string> = new Set([
  "CLAUDE_CODE_ENABLE_TODO_TOOLS", // Adds to-do tools, which `--tools ""` leaves out anyway.
]);

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);

const expandHome = (path: string, home: string) =>
  path === "~" ? home : path.startsWith("~/") ? NodePath.join(home, path.slice(2)) : path;

function canonicalPath(path: string) {
  try {
    return NodeFS.realpathSync(path);
  } catch {
    return path;
  }
}

/** How to run one instance's CLI, or why the gateway must not. */
function resolveInstance(
  provider: ServerProvider,
  { providerInstances }: T3State["settings"],
  home: string,
): Pick<GatewayModel, "binary" | "configDirectory"> | string {
  // Claude Code can run with no tools. Codex and Antigravity always hand the model tools of their
  // own, which Rakazo cannot see or approve, and no other driver has been checked.
  if (provider.driver !== "claudeAgent") return "the gateway serves only Claude";
  const instance = Object.hasOwn(providerInstances, provider.instanceId)
    ? providerInstances[provider.instanceId]
    : undefined;
  if (instance !== undefined && instance.driver !== provider.driver) {
    return "T3 now runs another provider under this instance";
  }
  const enabled = resolveProjectProviderInstanceEnabled(
    { providerInstances, projectSettingsOverrides: {} },
    null,
    provider.instanceId,
  );
  if (!enabled || !provider.enabled) return "the instance is disabled in T3";
  if (
    !isProviderAvailable(provider) ||
    !provider.installed ||
    provider.status !== "ready" ||
    provider.auth.status === "unauthenticated"
  ) {
    return "the instance is not ready in T3";
  }
  const unknownVariable = instance?.environment?.find(({ name }) => !HARMLESS_VARIABLES.has(name));
  if (unknownVariable !== undefined) {
    return `the instance sets ${unknownVariable.name}, which the gateway does not read`;
  }
  const config = Option.getOrUndefined(decodeClaudeSettings(instance?.config ?? {}));
  if (config === undefined) return "the instance's settings are not readable";
  if (config.launchArgs.trim()) {
    return "the instance sets launch arguments, which could give the model tools";
  }
  const binary = expandHome(config.binaryPath, home);
  if (binary.includes("/") && !NodePath.isAbsolute(binary)) {
    return "the instance's binary path is relative";
  }
  const configDirectory = config.homePath ? expandHome(config.homePath, home) : undefined;
  if (configDirectory !== undefined && !NodePath.isAbsolute(configDirectory)) {
    return "the instance's Claude home is relative";
  }
  // T3 names the home it signs in from here. Any other home may be another account.
  const signedInFrom = provider.continuation?.groupKey;
  const claudeHome = canonicalPath(configDirectory ?? NodePath.join(home, ".claude"));
  if (signedInFrom !== undefined && signedInFrom !== `claude:home:${claudeHome}`) {
    return "T3 signs the instance in from another Claude home";
  }
  return { binary, configDirectory };
}

function resolveEfforts(
  provider: ServerProvider,
  model: ServerProviderModel,
  preferred: ServerSettings["defaultModelSelection"],
): Pick<GatewayModel, "efforts" | "defaultEffort"> {
  const isPreferred =
    preferred?.instanceId === provider.instanceId && preferred.model === model.slug;
  const descriptor = getProviderOptionDescriptors({
    caps: model.capabilities ?? {},
    selections: isPreferred ? preferred.options : undefined,
  }).find((candidate) => candidate.id === "effort");
  if (descriptor?.type !== "select") return { efforts: [], defaultEffort: undefined };
  const efforts = CLAUDE_EFFORTS.filter((effort) =>
    descriptor.options.some((option) => option.id === effort),
  );
  const selected = getProviderOptionCurrentValue(descriptor);
  // Chief has always planned on Opus at xhigh; T3's own default for new Opus threads is lower.
  const chiefOnOpus = OPUS_MODEL_ID.test(model.slug)
    ? efforts.find((effort) => effort === "xhigh")
    : undefined;
  return { efforts, defaultEffort: chiefOnOpus ?? efforts.find((effort) => effort === selected) };
}

export function resolveGatewayModels({ providers, settings }: T3State, home: string) {
  const served = new Map<string, GatewayModel>();
  const refused = new Map<string, string>();
  for (const provider of providers) {
    const instance = resolveInstance(provider, settings, home);
    const hidden = settings.providerModelPreferences?.[provider.instanceId]?.hiddenModels ?? [];
    for (const model of provider.models) {
      const id = `${provider.instanceId}/${model.slug}`;
      if (typeof instance === "string") refused.set(id, instance);
      else if (hidden.includes(model.slug)) refused.set(id, "the model is hidden in T3");
      else if (!CLAUDE_MODEL_ID.test(model.slug)) {
        refused.set(id, "only full Claude model ids can be confirmed");
      } else {
        served.set(id, {
          id,
          instanceId: provider.instanceId,
          slug: model.slug,
          ...resolveEfforts(provider, model, settings.defaultModelSelection),
          ...instance,
        });
      }
    }
  }
  return { served, refused } satisfies GatewayModels;
}
