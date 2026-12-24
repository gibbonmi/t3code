import {
  COMPATIBLE_PROVIDER,
  sameModel,
  type TaskModel,
  type TaskModelPick,
} from "@t3tools/client-runtime/rakazo";
import {
  type BotOffer,
  offeredModel,
  type ShownModel,
} from "@t3tools/client-runtime/rakazo-models";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useClientSettings } from "../hooks/useSettings";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { effortModel, modelName, offeredCatalog, type T3Catalog } from "./RakazoAsk.logic";
import type { ComposerControlSize } from "./chat/ComposerControl";
import { ComposerEffortColumn, describeComposerEffort } from "./chat/ComposerModelEffort";
import { DockedPickerContext, ProviderModelPicker } from "./chat/ProviderModelPicker";
import type { TraitsSelectionInput } from "./chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "./settings/settingsLayout";
import { toastManager } from "./ui/toast";

/** Says when Rakazo runs another model than the one picked, such as a workspace's fixed model. */
export function useSubstituteWarning(t3Models: T3Catalog) {
  const gt = useGT();
  return (
    chosen: TaskModel,
    runs: { provider: string; modelId: string } | null,
    offer: BotOffer,
  ) => {
    if (!runs) return;
    const chosenName = modelName(t3Models, chosen);
    // Only a model on the picker is named, so a raw T3 model id never reaches the screen.
    const known = offer.models.find(
      (model) => model.provider === runs.provider && model.modelId === runs.modelId,
    );
    toastManager.add({
      type: "warning",
      title: known
        ? gt`Rakazo runs ${{ model: known.label }}, not ${{ chosen: chosenName }}`
        : gt`Rakazo didn't keep ${{ chosen: chosenName }} for this task`,
    });
  };
}

// A bot's own model on a provider T3 has nothing to do with sits on the picker's rail as Rakazo's.
const rakazoInstanceId = ProviderInstanceId.make("rakazo_default");
const rakazoEntries = deriveProviderInstanceEntries([
  {
    instanceId: rakazoInstanceId,
    driver: ProviderDriverKind.make("rakazo"),
    displayName: "Rakazo",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "1970-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  },
]);

export function useShownModelName(t3Models: T3Catalog) {
  const gt = useGT();
  return (shown: ShownModel, botName: string) => {
    switch (shown.kind) {
      case "runs":
        return modelName(t3Models, shown.model);
      case "unconfirmed":
        return gt`${{ model: modelName(t3Models, shown.model) }} (not confirmed)`;
      case "unavailable":
        return gt`${{ model: modelName(t3Models, shown.model) }} (Unavailable)`;
      case "unnamed":
        return shown.follows === "bot"
          ? gt`${{ bot: botName }} default (not confirmed)`
          : gt`Model not confirmed`;
      case "none":
        return gt`Choose model`;
      case "reading":
        return gt`Loading…`;
    }
  };
}

/** T3's own model and effort picker, listing only what Rakazo can run this bot on. */
export function RakazoModelPicker({
  t3Models,
  offer,
  botName,
  value: shown,
  current,
  disabled,
  size,
  popupAlign,
  popupSide,
  labelFor,
  onPick,
}: {
  t3Models: T3Catalog;
  offer: BotOffer;
  botName: string;
  value: ShownModel;
  current: TaskModelPick | null;
  disabled: boolean;
  size: ComposerControlSize;
  popupAlign: "start" | "end";
  popupSide: "top" | "bottom";
  /** Names what the pick acts on, for screen readers. */
  labelFor: (model: string) => string;
  onPick: (pick: TaskModelPick) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nameOf = useShownModelName(t3Models);
  const effortDisplay = useClientSettings((settings) => settings.effortDisplay);
  const [open, setOpen] = useState(false);
  // A run that starts takes the open picker away for good, not until it ends.
  if (open && disabled) setOpen(false);

  const { entries, options } = offeredCatalog(t3Models, offer.models);
  const { botDefault } = offer;
  const plainDefaultName =
    botDefault &&
    gt`${{ bot: botName }} default · ${{ model: modelName(t3Models, { ...botDefault, thinkingLevel: null }) }}`;
  const botDefaultName =
    plainDefaultName && offer.defaultUnconfirmed
      ? gt`${{ model: plainDefaultName }} (not confirmed)`
      : plainDefaultName;
  const instanceEntries = botDefault ? [...entries, ...rakazoEntries] : entries;
  const modelOptionsByInstance =
    botDefault && botDefaultName
      ? new Map([
          ...options,
          [
            rakazoInstanceId,
            [
              {
                slug: botDefault.modelId,
                name: botDefaultName,
                isCustom: false,
              },
            ],
          ] as const,
        ])
      : options;

  const value = "model" in shown ? shown.model : null;
  // Rakazo can report another default than the bot's model a person picked before.
  const followsBot = current !== null && current.followBot && sameModel(current, botDefault);
  const choice = followsBot ? undefined : offer.models.find((model) => sameModel(model, current));
  const model = choice && t3Models.models.find((item) => item.modelId === choice.modelId);
  const wantedInstance = entries.find(
    (entry) =>
      value?.provider === COMPATIBLE_PROVIDER && value.modelId.startsWith(entry.instanceId + "/"),
  );
  const activeInstanceId = followsBot
    ? rakazoInstanceId
    : (model?.instanceId ?? wantedInstance?.instanceId ?? instanceEntries[0]?.instanceId);
  if (!activeInstanceId) return null;

  const effortId = model?.effort?.id;
  const traits: TraitsSelectionInput | null =
    model && choice && current
      ? {
          provider: entries.find((entry) => entry.instanceId === model.instanceId)!.driverKind,
          instanceId: model.instanceId,
          models: [effortModel(model, choice)],
          model: model.option.slug,
          modelOptions:
            effortId && current.thinkingLevel
              ? [{ id: effortId, value: current.thinkingLevel }]
              : [],
          allowPromptInjectedEffort: false,
          onModelOptionsChange: (next) => {
            const level = next?.find((option) => option.id === effortId)?.value;
            const wanted = choice.levels.find((item) => item === level);
            if (wanted && !disabled) onPick({ ...current, thinkingLevel: wanted });
          },
        }
      : null;
  const effort = describeComposerEffort(traits, effortDisplay, size, messages);
  const name =
    followsBot && botDefaultName ? botDefaultName : model ? model.label : nameOf(shown, botName);

  function pickModel(instanceId: ProviderInstanceId, slug: string) {
    const picked = t3Models.models.find(
      (item) => item.instanceId === instanceId && item.option.slug === slug,
    );
    const toDefault = instanceId === rakazoInstanceId;
    const next = toDefault
      ? botDefault
      : offer.models.find((item) => item.modelId === picked?.modelId);
    if (!next || (toDefault === followsBot && sameModel(next, current))) return;
    // An effort left at its model's default is not a wish, and one on a model no longer offered
    // can't be told from a default, so the next model uses its own.
    const wished =
      !current || (choice && current.thinkingLevel === choice.defaultLevel)
        ? null
        : value?.thinkingLevel;
    const pick = offeredModel(toDefault ? offer : { ...offer, botDefault: null }, {
      ...next,
      thinkingLevel: wished ?? null,
    });
    if (pick) onPick(pick);
  }

  const column = <ComposerEffortColumn traits={traits} />;
  return (
    <ProviderModelPicker
      environmentId={t3Models.environmentId}
      activeInstanceId={activeInstanceId}
      model={followsBot ? (botDefault?.modelId ?? "") : (model?.option.slug ?? "")}
      lockedProvider={null}
      instanceEntries={instanceEntries}
      modelOptionsByInstance={modelOptionsByInstance}
      size={size}
      popupAlign={popupAlign}
      popupSide={popupSide}
      disabled={disabled}
      open={open && !disabled}
      onOpenChange={setOpen}
      triggerClassName={
        "group/model-trigger " + SETTINGS_PICKER_TRIGGER_CLASSNAME + " shrink sm:max-w-none"
      }
      // Without a match the picker would show the first model it lists.
      {...(followsBot || model ? {} : { triggerLabel: name })}
      triggerAriaLabel={labelFor(name)}
      triggerSuffix={effort.suffix}
      triggerDetail={effort.detail}
      effortColumn={
        current ? (
          column
        ) : (
          <DockedPickerContext value={{ modelLabel: "" }}>{column}</DockedPickerContext>
        )
      }
      onInstanceModelChange={pickModel}
    />
  );
}
