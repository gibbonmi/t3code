import {
  effortFor,
  type NextTurn,
  type ReportedModel,
  sameModel,
  type t3CodeModels,
  type TaskModel,
  type TaskModelPick,
  type WorkspaceBot,
} from "./rakazo.ts";

type T3Offer = ReturnType<typeof t3CodeModels<TaskModel>>;
/** What Rakazo can run one bot on: T3's models, then the bot's default. */
export type BotOffer = T3Offer & { defaultUnconfirmed?: boolean };

export type ShownModel =
  | { kind: "runs" | "unconfirmed" | "unavailable"; model: TaskModel }
  /** Rakazo could not say in time which model is due, by the bot's default or the task's choice. */
  | { kind: "unnamed"; follows: "bot" | "task" }
  | { kind: "none" };

/** The offered model as Rakazo would run it, or null when nothing on offer matches. */
export function offeredModel(
  offer: Pick<BotOffer, "models" | "botDefault">,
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

/** The picker never shows or sets a bot default's effort, so that effort is no part of a pick. */
export function samePick(left: TaskModelPick | null, right: TaskModelPick | null) {
  if (!left || !right) return left === right;
  return (
    sameModel(left, right) &&
    ((left.followBot && right.followBot) || left.thinkingLevel === right.thinkingLevel)
  );
}

/** A pick exactly as it was made, or null while its model or effort is not on offer. */
export function keptPick(offer: BotOffer, pick: TaskModelPick) {
  const offered = offeredModel(offer, pick);
  return offered && samePick(offered, pick) ? offered : null;
}

/** Rakazo reports no effort, so one is named only when the report is the model `chosen` saved. */
function withEffort(model: Omit<TaskModel, "thinkingLevel">, chosen: TaskModel | null): TaskModel {
  return {
    ...model,
    thinkingLevel: sameModel(chosen, model) ? (chosen?.thinkingLevel ?? null) : null,
  };
}

function shownReport(
  report: ReportedModel,
  chosen: TaskModel | null,
  follows: "bot" | "task",
): ShownModel {
  if (report.kind === "none")
    return chosen ? { kind: "unavailable", model: chosen } : { kind: "none" };
  if (!report.model) return { kind: "unnamed", follows };
  return { kind: report.kind, model: withEffort(report.model, chosen) };
}

/**
 * The default Rakazo reports for a bot. Null without a report, or while it is the bot's own model
 * and on offer, which then goes out by name at the effort the picker shows.
 */
function reportedDefault(
  offer: T3Offer,
  bot: WorkspaceBot | undefined,
  leftToRakazo = false,
): ShownModel | null {
  const report = bot?.newTaskModel;
  if (!report) return null;
  const ownIsDefault = report.kind === "runs" && sameModel(report.model, bot.model);
  if (!leftToRakazo && ownIsDefault && offeredModel(offer, bot.model)) return null;
  return shownReport(report, bot.model, "bot");
}

function offerWithDefault(offer: T3Offer, byDefault: ShownModel | null): BotOffer {
  if (!byDefault) return offer;
  const named = byDefault.kind === "runs" || byDefault.kind === "unconfirmed";
  return {
    ...offer,
    botDefault: named ? byDefault.model : null,
    defaultUnconfirmed: byDefault.kind === "unconfirmed",
  };
}

/** What an ask shows and sends. A pick or a bot's model that can't run stays named, never swapped. */
export function askModel(
  t3Offer: T3Offer,
  bot: WorkspaceBot | undefined,
  picked: TaskModelPick | "default" | null,
) {
  const byDefault = reportedDefault(t3Offer, bot, picked === "default");
  const named = picked === "default" ? null : picked;
  const offer = offerWithDefault(t3Offer, byDefault);
  if (byDefault && !named)
    return {
      offer,
      shown: byDefault,
      current: byDefault.kind === "runs" ? offeredModel(offer, byDefault.model) : null,
      sends: null,
      ready: byDefault.kind !== "unavailable" && byDefault.kind !== "none",
      hasDefault: true,
      followsRakazo: true,
    };
  const wanted = named ?? bot?.model ?? null;
  const choice = named ? keptPick(t3Offer, named) : offeredModel(t3Offer, wanted);
  const shown: ShownModel = wanted
    ? { kind: choice ? "runs" : "unavailable", model: wanted }
    : { kind: "none" };
  return {
    offer,
    shown,
    current: choice,
    sends: choice,
    ready: choice !== null,
    hasDefault: byDefault !== null,
    followsRakazo: false,
  };
}

/** What a task's next turn shows, with `shown` null when there is nothing to say. */
export function nextTurnShown({
  t3Offer,
  bot,
  nextTurn,
  own,
  standingPick,
  reportsModels,
}: {
  t3Offer: T3Offer;
  bot: WorkspaceBot | undefined;
  nextTurn: NextTurn | null;
  own: TaskModel | null;
  /** A pick newer than `nextTurn`. */
  standingPick: TaskModelPick | null;
  reportsModels: boolean;
}) {
  const byDefault = reportedDefault(t3Offer, bot);
  const offer = offerWithDefault(t3Offer, byDefault);
  const canPick = (model: TaskModel | null) =>
    offer.models.length > 0 || (offer.botDefault !== null && !sameModel(offer.botDefault, model));
  const offered = (model: TaskModel) => offeredModel(own ? t3Offer : offer, model);
  const checkedHere = (model: TaskModel): ShownModel => ({
    kind: offered(model) || !canPick(model) ? "runs" : "unavailable",
    model,
  });
  function show(): ShownModel | null {
    if (standingPick)
      return standingPick.followBot && byDefault ? byDefault : checkedHere(standingPick);
    if (!nextTurn) return null;
    const { runs } = nextTurn;
    const chosen = own ?? bot?.model ?? null;
    // An older Rakazo names the saved model without checking that it starts.
    if (!reportsModels && runs.kind !== "unconfirmed")
      return runs.kind === "runs" ? checkedHere(withEffort(runs.model, chosen)) : null;
    return shownReport(runs, chosen, own ? "task" : "bot");
  }
  const shown = show();
  return {
    offer,
    shown: shown?.kind === "none" && !offer.models.length ? null : shown,
    current: shown?.kind === "runs" ? offered(shown.model) : null,
    canPick: canPick(shown && "model" in shown ? shown.model : null),
  };
}
