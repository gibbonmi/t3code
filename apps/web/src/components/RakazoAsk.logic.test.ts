import {
  type AskRequest,
  EFFORTS,
  type ModelChoice,
  t3CodeModels,
  type TaskModel,
} from "@t3tools/client-runtime/rakazo";
import { keptPick, offeredModel } from "@t3tools/client-runtime/rakazo-models";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@t3tools/contracts/settings";
import { expect, it } from "vite-plus/test";
import {
  effortModel,
  liveT3Models,
  modelName,
  offeredCatalog,
  replayOf,
  sentModel,
  settleAsk,
} from "./RakazoAsk.logic";

function provider(
  instanceId: string,
  driver: string,
  models: ReadonlyArray<
    Pick<ServerProviderModel, "slug" | "name" | "subProvider"> &
      Partial<Pick<ServerProviderModel, "capabilities">>
  >,
  state: Partial<Pick<ServerProvider, "status" | "auth" | "displayName" | "subProviders">> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-20T00:00:00.000Z",
    models: models.map((model) => ({ capabilities: {}, ...model, isCustom: false })),
    slashCommands: [],
    skills: [],
    ...state,
  };
}

it("names each ready T3 model by its instance, the way Rakazo's T3 Code connection enables it", () => {
  const opus = { slug: "claude-opus-5-5", name: "Claude Opus 5.5" };
  const providers = [
    provider("claudeAgent", "claudeAgent", [opus, { slug: "claude-haiku-5-5", name: "Haiku" }]),
    provider("claude_work", "claudeAgent", [opus], { displayName: "Claude Work" }),
    // This machine turned Codex off; the snapshot still says enabled.
    provider("codex", "codex", [{ slug: "gpt-5.5", name: "GPT-5.5" }]),
    provider("cursor", "cursor", [{ slug: "auto", name: "Auto" }], { status: "warning" }),
    provider("opencode", "opencode", [{ slug: "qwen3", name: "Qwen3" }], {
      auth: { status: "unauthenticated" },
    }),
    provider(
      "fx",
      "fx",
      [
        { slug: "local/llama", name: "Llama", subProvider: "local" },
        { slug: "cloud/kimi", name: "Kimi", subProvider: "cloud" },
      ],
      { subProviders: [{ name: "local" }, { name: "cloud", unavailableReason: "Signed out" }] },
    ),
  ];
  const instance = (driver: string, enabled: boolean) => ({
    driver: ProviderDriverKind.make(driver),
    enabled,
  });
  const settings: UnifiedSettings = {
    ...DEFAULT_UNIFIED_SETTINGS,
    providerInstances: {
      [ProviderInstanceId.make("claudeAgent")]: instance("claudeAgent", true),
      [ProviderInstanceId.make("claude_work")]: instance("claudeAgent", true),
      [ProviderInstanceId.make("codex")]: instance("codex", false),
      [ProviderInstanceId.make("cursor")]: instance("cursor", true),
      [ProviderInstanceId.make("opencode")]: instance("opencode", true),
      [ProviderInstanceId.make("fx")]: instance("fx", true),
    },
    providerModelPreferences: {
      [ProviderInstanceId.make("claudeAgent")]: {
        hiddenModels: ["claude-haiku-5-5"],
        modelOrder: [],
      },
    },
  };

  const live = liveT3Models(providers, settings, null);
  expect(live.instanceIds).toEqual([
    "claudeAgent",
    "claude_work",
    "codex",
    "cursor",
    "opencode",
    "fx",
  ]);
  expect(live.models.map(({ modelId, label }) => ({ modelId, label }))).toEqual([
    { modelId: "claudeAgent/claude-opus-5-5", label: "Claude Opus 5.5 · Claude" },
    { modelId: "claude_work/claude-opus-5-5", label: "Claude Opus 5.5 · Claude Work" },
    { modelId: "fx/local/llama", label: "Llama · fx" },
  ]);

  const t3Code = {
    provider: "openai-compatible",
    label: "T3 Code",
    modelId: "claudeAgent/claude-opus-5-5",
    enabledModelIds: [
      "claudeAgent/claude-opus-5-5",
      "claude_work/claude-opus-5-5",
      "claudeAgent/claude-haiku-5-5",
      "codex/gpt-5.5",
    ],
  };
  const chief = { provider: "openai-compatible", modelId: "claudeAgent/claude-opus-5-5" };
  expect(t3CodeModels([t3Code], live, chief)).toMatchObject({
    models: [
      { modelId: "claudeAgent/claude-opus-5-5" },
      { modelId: "claude_work/claude-opus-5-5" },
    ],
    botChoice: { modelId: "claudeAgent/claude-opus-5-5" },
    botDefault: null,
    notRunning: 2,
  });
  // A bot pinned to a hidden or turned-off model gets no way around it.
  for (const modelId of ["claudeAgent/claude-haiku-5-5", "codex/gpt-5.5"])
    expect(t3CodeModels([t3Code], live, { provider: "openai-compatible", modelId })).toMatchObject({
      botChoice: null,
      botDefault: null,
    });
});

it("lists only what Rakazo offers, with the model's own effort words cut to the shared levels", () => {
  const effort = {
    id: "effort",
    label: "Reasoning",
    type: "select" as const,
    options: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium", isDefault: true },
      { id: "xhigh", label: "Extra High" },
      { id: "ultracode", label: "Ultracode" },
      { id: "ultrathink", label: "Ultrathink" },
    ],
    promptInjectedValues: ["ultrathink"],
  };
  const live = liveT3Models(
    [
      provider("claudeAgent", "claudeAgent", [
        {
          slug: "claude-opus-5-5",
          name: "Claude Opus 5.5",
          capabilities: {
            optionDescriptors: [{ id: "fastMode", label: "Fast", type: "boolean" }, effort],
          },
        },
        { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
      ]),
      provider("codex", "codex", [{ slug: "gpt-5.5", name: "GPT-5.5" }]),
      provider(
        "fx",
        "fx",
        [
          { slug: "local/llama", name: "Llama", subProvider: "local" },
          { slug: "cloud/kimi", name: "Kimi", subProvider: "cloud" },
        ],
        { subProviders: [{ name: "local" }, { name: "cloud" }] },
      ),
    ],
    {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [ProviderInstanceId.make("fx")]: { driver: ProviderDriverKind.make("fx"), enabled: true },
      },
    },
    null,
  );
  const opus = live.models.find((model) => model.modelId === "claudeAgent/claude-opus-5-5");
  if (!opus) throw new Error("Expected Opus");
  // Levels only T3 knows, or that a prompt switches on, mean nothing to Rakazo.
  expect(opus.levels).toEqual(["low", "medium", "xhigh"]);
  expect(live.models.find((model) => model.modelId === "codex/gpt-5.5")?.levels).toEqual([]);

  const choice = (modelId: string): ModelChoice => ({
    provider: "openai-compatible",
    modelId,
    label: modelId,
    levels: ["low", "xhigh"],
    defaultLevel: "xhigh",
  });
  const offered = offeredCatalog(live, [choice(opus.modelId), choice("fx/local/llama")]);
  expect(offered.entries.map((entry) => entry.instanceId)).toEqual(["claudeAgent", "fx"]);
  expect(offered.entries[1]?.snapshot.subProviders).toEqual([{ name: "local" }]);
  expect([...offered.options.values()].flat().map((option) => option.slug)).toEqual([
    "claude-opus-5-5",
    "local/llama",
  ]);
  // Rakazo's connection sets the default, not the model's own.
  expect(effortModel(opus, choice(opus.modelId)).capabilities?.optionDescriptors).toEqual([
    {
      id: "effort",
      label: "Reasoning",
      type: "select",
      options: [
        { id: "low", label: "Low" },
        { id: "xhigh", label: "Extra High", isDefault: true },
      ],
    },
  ]);

  const named = (modelId: string, thinkingLevel: string | null = null) =>
    modelName(live, { provider: "openai-compatible", modelId, thinkingLevel });
  expect(named(opus.modelId, "xhigh")).toBe("Claude Opus 5.5 · Claude · Extra High");
  expect(named("claudeAgent/retired")).toBe("retired · Claude");
  expect(named("gone/model")).toBe("gone/model");
});

it("replays a key only for the same ask, and calls it unanswered only when no reply came", () => {
  const ask = (modelId: string): AskRequest => ({
    spaceId: "home",
    projectId: "rakazo",
    botId: "chief",
    prompt: "Fix the clock",
    model: { provider: "openai-compatible", modelId, thinkingLevel: "high", followBot: false },
  });
  const onOpus = { request: ask("claudeAgent/opus"), clientNonce: "t3:opus" };
  const onGpt = { request: ask("codex/gpt"), clientNonce: "t3:gpt" };
  const lost = settleAsk([], onOpus, "failed");
  expect(replayOf(lost, ask("claudeAgent/opus"))).toEqual({ ...onOpus, answered: false });
  // Chief's default can change meanwhile. The person's words still go out on the model they sent.
  expect(sentModel(lost, "chief", "Fix the clock")).toEqual(onOpus.request.model);
  expect(sentModel(lost, "chief", "Fix the clock now")).toBeNull();
  expect(sentModel(lost, "builder", "Fix the clock")).toBeNull();
  const leftToRakazo = { request: { ...onOpus.request, model: null }, clientNonce: "t3:default" };
  const lostDefault = settleAsk([], leftToRakazo, "failed");
  expect(sentModel(lostDefault, "chief", "Fix the clock")).toBe("default");
  expect(replayOf(lostDefault, leftToRakazo.request)?.clientNonce).toBe("t3:default");
  expect(replayOf(lostDefault, onOpus.request)).toBeNull();

  // Trying another model doesn't forget the first ask, which may have saved a task.
  expect(replayOf(lost, onGpt.request)).toBeNull();
  const refused = settleAsk(lost, onGpt, "refused");
  expect(replayOf(refused, onGpt.request)).toEqual({ ...onGpt, answered: true });
  expect(replayOf(refused, onOpus.request)).toEqual({ ...onOpus, answered: false });
  expect(settleAsk(refused, onGpt, "unavailable")).toEqual(refused);
  expect(replayOf(settleAsk(refused, onGpt, "failed"), onGpt.request)?.answered).toBe(false);
  expect(settleAsk(refused, onOpus, "created")).toEqual([{ ...onGpt, answered: true }]);
});

it("sends a retry as it first went out, or waits for a new pick when its effort is gone", () => {
  const opus = { modelId: "claudeAgent/opus", label: "Opus", levels: EFFORTS };
  const live = { models: [opus], instanceIds: ["claudeAgent"] };
  const connection = {
    provider: "openai-compatible",
    label: "T3 Code",
    enabledModelIds: [opus.modelId],
    modelSettings: { [opus.modelId]: { reasoning: true, thinkingLevel: "xhigh" } },
  };
  // Anthropic Messages has no xhigh.
  const noXhigh = { ...connection, apiProtocol: "anthropic-messages" };
  const lostOn = (offer: ReturnType<typeof t3CodeModels<TaskModel>>, wanted: TaskModel) => {
    const model = offeredModel(offer, wanted);
    if (!model) throw new Error("Expected a model on offer");
    const request = {
      spaceId: "home",
      projectId: "rakazo",
      botId: "chief",
      prompt: "Fix the clock",
      model,
    };
    const unsettled = settleAsk([], { request, clientNonce: "t3:first" }, "failed");
    const sent = sentModel(unsettled, "chief", "Fix the clock");
    if (!sent || sent === "default") throw new Error("Expected the model it was sent on");
    return { request, unsettled, sent };
  };

  const onT3 = { provider: "openai-compatible", modelId: opus.modelId, thinkingLevel: null };
  const xhigh = lostOn(t3CodeModels([connection], live, onT3), onT3);
  expect(xhigh.sent.thinkingLevel).toBe("xhigh");
  const reduced = t3CodeModels([noXhigh], live, onT3);
  expect(keptPick(reduced, xhigh.sent)).toBeNull();
  // Choosing the model again takes an effort it has now, and that is another ask.
  const chosen = offeredModel(reduced, onT3)!;
  expect(keptPick(reduced, chosen)).toEqual({ ...onT3, thinkingLevel: "medium", followBot: false });
  expect(replayOf(xhigh.unsettled, { ...xhigh.request, model: chosen })).toBeNull();
  const restored = keptPick(t3CodeModels([connection], live, onT3), xhigh.sent)!;
  expect(replayOf(xhigh.unsettled, { ...xhigh.request, model: restored })?.clientNonce).toBe(
    "t3:first",
  );

  // The picker never shows a bot default's effort, so its change in Rakazo is not the person's.
  const atHigh = { provider: "anthropic", modelId: "sonnet", thinkingLevel: "high" };
  const onDefault = lostOn(t3CodeModels([connection], live, atHigh), atHigh);
  const lowered = t3CodeModels([connection], live, { ...atHigh, thinkingLevel: "low" });
  const model = keptPick(lowered, onDefault.sent)!;
  expect(replayOf(onDefault.unsettled, { ...onDefault.request, model })).toEqual({
    request: onDefault.request,
    clientNonce: "t3:first",
    answered: false,
  });
});
