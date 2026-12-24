import {
  type askBot,
  type AskRequest,
  COMPATIBLE_PROVIDER,
  effortFor,
  EFFORTS,
  type LiveT3,
  type ModelChoice,
  type ReportedModel,
  reportShown,
  sameModel,
  stoppedInT3,
  t3ModelId,
  type TaskModel,
  type TaskModelPick,
  type t3CodeModels,
  type WorkspaceBot,
} from "@t3tools/client-runtime/rakazo";
import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type {
  EnvironmentId,
  ProviderInstanceId,
  SelectProviderOptionDescriptor,
  ServerProvider,
  ServerProviderModel,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { createModelCapabilities } from "@t3tools/shared/model";
import { type AppModelOption, getAppModelOptionsForInstance } from "../modelSelection";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  type ProviderInstanceEntry,
} from "../providerInstances";
import { getProviderModelCapabilities } from "../providerModels";
import type { SavedAsk } from "./RakazoVisit";

type T3Model = LiveT3["models"][number] & {
  instanceId: ProviderInstanceId;
  option: AppModelOption;
  /** The model's own effort control, whose words the picker keeps. */
  effort: SelectProviderOptionDescriptor | null;
};
/** What `LiveT3` tells the client, with what T3's own picker needs to draw it. */
export type T3Catalog = Pick<LiveT3, "instanceIds"> & {
  environmentId: EnvironmentId | null;
  models: ReadonlyArray<T3Model>;
  entries: ReadonlyArray<ProviderInstanceEntry>;
};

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
  environmentId: EnvironmentId | null,
): T3Catalog {
  const entries = applyProviderInstanceSettings(
    deriveProviderInstanceEntries(providers),
    settings,
    null,
  );
  return {
    environmentId,
    entries,
    instanceIds: entries.map((entry) => entry.instanceId),
    models: entries.filter(readyAndSignedIn).flatMap((entry) => {
      const down = new Set(
        entry.snapshot.subProviders?.flatMap((backend) =>
          backend.unavailableReason === undefined ? [] : [backend.name],
        ),
      );
      return getAppModelOptionsForInstance(settings, entry).flatMap((option): T3Model[] => {
        if (option.isUnavailable || (option.subProvider && down.has(option.subProvider))) return [];
        const { optionDescriptors } = getProviderModelCapabilities(
          entry.models,
          option.slug,
          entry.driverKind,
        );
        const effort = optionDescriptors?.find(isReasoningSelect) ?? null;
        const named = new Set(
          effort ? selectableProviderOptionChoices(effort).map((choice) => choice.id) : [],
        );
        return [
          {
            modelId: t3ModelId(entry.instanceId, option.slug),
            label: `${option.name} · ${entry.displayName}`,
            levels: EFFORTS.filter((level) => named.has(level)),
            instanceId: entry.instanceId,
            option,
            effort,
          },
        ];
      });
    }),
  };
}

/** The offered models on their own instances, so T3's picker lists nothing Rakazo would not run. */
export function offeredCatalog(catalog: T3Catalog, choices: ReadonlyArray<ModelChoice>) {
  const offered = new Set(choices.map((choice) => choice.modelId));
  const options = new Map<ProviderInstanceId, AppModelOption[]>();
  for (const model of catalog.models) {
    if (!offered.has(model.modelId)) continue;
    const listed = options.get(model.instanceId);
    if (listed) listed.push(model.option);
    else options.set(model.instanceId, [model.option]);
  }
  const entries = catalog.entries.flatMap((entry): ProviderInstanceEntry[] => {
    const listed = options.get(entry.instanceId);
    if (!listed) return [];
    const { subProviders, ...snapshot } = entry.snapshot;
    if (!subProviders) return [entry];
    // A backend with nothing on offer would show as an empty heading.
    const kept = subProviders.filter((backend) =>
      listed.some((option) => option.subProvider === backend.name),
    );
    return [{ ...entry, snapshot: kept.length ? { ...snapshot, subProviders: kept } : snapshot }];
  });
  return { entries, options };
}

/** The one model T3's effort column reads: its own effort words, cut to the levels on offer. */
export function effortModel(model: T3Model, choice: ModelChoice): ServerProviderModel {
  const { slug, name } = model.option;
  const options = (model.effort?.options ?? []).flatMap(({ isDefault: _, ...option }) =>
    choice.levels.some((level) => level === option.id)
      ? [option.id === choice.defaultLevel ? { ...option, isDefault: true } : option]
      : [],
  );
  return {
    slug,
    name,
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors:
        model.effort && options.length
          ? [{ id: model.effort.id, label: model.effort.label, type: "select", options }]
          : [],
    }),
  };
}

/** The model and effort in the words T3's picker uses, also for a model it no longer offers. */
export function modelName(catalog: T3Catalog, model: TaskModel) {
  if (model.provider !== COMPATIBLE_PROVIDER) return model.modelId;
  const live = catalog.models.find((item) => item.modelId === model.modelId);
  if (live) {
    const effort = live.effort?.options.find((option) => option.id === model.thinkingLevel);
    return effort ? `${live.label} · ${effort.label}` : live.label;
  }
  const entry = catalog.entries.find((item) => model.modelId.startsWith(item.instanceId + "/"));
  if (!entry) return model.modelId;
  const slug = model.modelId.slice(entry.instanceId.length + 1);
  const name = entry.models.find((item) => item.slug === slug)?.name ?? slug;
  return `${name} · ${entry.displayName}`;
}

/** The offered model as Rakazo would run it, or null when nothing on offer matches. */
export function offeredModel(
  offer: { models: ReadonlyArray<ModelChoice>; botDefault: TaskModel | null },
  wanted: TaskModel | null,
): TaskModelPick | null {
  if (!wanted) return null;
  const { botDefault } = offer;
  if (botDefault && sameModel(botDefault, wanted)) return { ...botDefault, followBot: true };
  const choice = offer.models.find((model) => sameModel(model, wanted));
  if (!choice) return null;
  return {
    provider: choice.provider,
    modelId: choice.modelId,
    thinkingLevel: effortFor(choice, wanted.thinkingLevel),
    followBot: false,
  };
}

/** What Rakazo can run one bot on, from `t3CodeModels`. */
export type BotOffer = ReturnType<typeof t3CodeModels<TaskModel>>;

export type ShownModel = {
  model: TaskModel | null;
  state: "runs" | "unconfirmed" | "unavailable";
};

export function shownReport(
  live: LiveT3,
  report: ReportedModel,
  chosen: TaskModel | null,
): ShownModel {
  const model = reportShown(report, chosen);
  const unavailable = report.kind === "none" || (model && stoppedInT3(live, model));
  return { model, state: unavailable ? "unavailable" : report.kind };
}

export function rakazoDefault(
  live: LiveT3,
  bot: WorkspaceBot | undefined,
  leftToRakazo = false,
): ShownModel | null {
  const report = bot?.newTaskModel;
  if (!report) return null;
  if (!leftToRakazo && report.kind === "runs" && sameModel(report.model, bot.model)) return null;
  return shownReport(live, report, bot.model);
}

export function offerWithDefault(offer: BotOffer, byDefault: ShownModel | null): BotOffer {
  if (!byDefault) return offer;
  return { ...offer, botDefault: byDefault.state === "unavailable" ? null : byDefault.model };
}

/** The picker never shows or sets a bot default's effort, so that effort is no part of a pick. */
function samePick(left: TaskModelPick | null, right: TaskModelPick | null) {
  if (!left || !right) return left === right;
  return (
    sameModel(left, right) &&
    ((left.followBot && right.followBot) || left.thinkingLevel === right.thinkingLevel)
  );
}

/** A pick exactly as it was made, or null while its model or effort is not on offer. */
export function keptPick(offer: Parameters<typeof offeredModel>[0], pick: TaskModelPick) {
  const offered = offeredModel(offer, pick);
  return offered && samePick(offered, pick) ? offered : null;
}

type UnsettledAsk = NonNullable<SavedAsk["unsettled"]>[number];

/** The unsettled ask this request repeats, at the effort it first went out with. */
export function replayOf(unsettled: ReadonlyArray<UnsettledAsk>, request: AskRequest) {
  const repeated = unsettled.find(
    ({ request: sent }) =>
      sent.spaceId === request.spaceId &&
      sent.projectId === request.projectId &&
      sent.botId === request.botId &&
      sent.prompt === request.prompt &&
      samePick(sent.model, request.model),
  );
  if (!repeated) return null;
  // `followBot` stays today's: once a model leaves T3's list, a stored pick of it can't be sent.
  const model = request.model &&
    repeated.request.model && {
      ...request.model,
      thinkingLevel: repeated.request.model.thinkingLevel,
    };
  return { ...repeated, request: { ...request, model } };
}

/** The model these words last went to this bot on, which a new default must not replace. */
export function sentModel(
  unsettled: ReadonlyArray<UnsettledAsk>,
  botId: string,
  prompt: string,
): TaskModelPick | "default" | null {
  const sent = unsettled.findLast(
    ({ request }) => request.botId === botId && request.prompt === prompt,
  );
  return sent ? (sent.request.model ?? "default") : null;
}

/** What an ask shows and sends. A pick or a bot's model that can't run stays named, never swapped. */
export function askModel(
  live: LiveT3,
  offer: BotOffer,
  bot: WorkspaceBot | undefined,
  picked: TaskModelPick | "default" | null,
) {
  const byDefault = rakazoDefault(live, bot, picked === "default");
  const named = picked === "default" ? null : picked;
  const shared = { offer: offerWithDefault(offer, byDefault), hasDefault: byDefault !== null };
  if (byDefault && !named) {
    const { model, state } = byDefault;
    return {
      ...shared,
      shown: byDefault,
      current: state === "runs" && model ? { ...model, followBot: true } : null,
      sends: null,
      ready: state !== "unavailable",
      followsRakazo: true,
    };
  }
  const wanted = named ?? bot?.model ?? null;
  const choice = named ? keptPick(offer, named) : offeredModel(offer, wanted);
  const shown: ShownModel = { model: wanted, state: "unavailable" };
  return {
    ...shared,
    shown,
    current: choice,
    sends: choice,
    ready: choice !== null,
    followsRakazo: false,
  };
}

/** What stays unsettled after an ask. A refusal can follow a saved task, so it keeps the key. */
export function settleAsk(
  unsettled: ReadonlyArray<UnsettledAsk>,
  ask: Pick<UnsettledAsk, "request" | "clientNonce">,
  outcome: Awaited<ReturnType<typeof askBot>>["kind"] | "failed",
) {
  // Rakazo dropped the model, so nothing was sent.
  if (outcome === "unavailable") return unsettled;
  const others = unsettled.filter(({ clientNonce }) => clientNonce !== ask.clientNonce);
  return outcome === "created" ? others : [...others, { ...ask, answered: outcome !== "failed" }];
}
