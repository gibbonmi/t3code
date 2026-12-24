import {
  askBot,
  t3CodeModels,
  T3_CODE_CONNECTION,
  type AskRequest,
  type ModelConnections,
  type WorkspaceBot,
} from "@t3tools/client-runtime/rakazo";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon, CircleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePrimarySettings } from "../hooks/useSettings";
import { randomUUID } from "../lib/utils";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import {
  keptPick,
  liveT3Models,
  modelName,
  offeredModel,
  offerWithDefault,
  rakazoDefault,
  replayOf,
  sentModel,
  settleAsk,
  type T3Catalog,
} from "./RakazoAsk.logic";
import { RakazoModelPicker, useShownModelName, useSubstituteWarning } from "./RakazoModelPicker";
import type { RakazoVisit, SavedAsk } from "./RakazoVisit";
import { Button } from "./ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { Spinner } from "./ui/spinner";
import { Textarea } from "./ui/textarea";

/** The models this T3's own providers can run now. */
export function useLiveT3Models() {
  const environmentId = usePrimaryEnvironmentId();
  const providersByEnvironment = useEnvironmentProviders();
  const settings = usePrimarySettings();
  return liveT3Models(
    (environmentId && providersByEnvironment.get(environmentId)) || [],
    settings,
    environmentId,
  );
}

export function RakazoAsk({
  visit,
  origin,
  workspace,
  project,
  bots,
  connections,
  t3Models,
  onCreated,
  onDenied,
  onUnavailable,
}: {
  visit: RakazoVisit;
  origin: string;
  workspace: { id: string };
  project: { id: string; name: string };
  bots: ReadonlyArray<WorkspaceBot>;
  connections: ModelConnections | null;
  t3Models: T3Catalog;
  onCreated: (taskId: string) => void;
  onDenied: () => void;
  /** Rakazo dropped the picked model since this page read its connection. */
  onUnavailable: () => void;
}) {
  const gt = useGT();
  // Each workspace and project keeps its own ask.
  const askKey = workspace.id + "\n" + project.id;
  const [saved, setSaved] = useState<SavedAsk>(() => visit.asks.get(askKey) ?? {});
  function save(change: SavedAsk) {
    const next = { ...visit.asks.get(askKey), ...change };
    visit.asks.set(askKey, next);
    setSaved(next);
  }
  const text = saved.text ?? "";
  // Rakazo trims the prompt too, so a stray newline doesn't make another ask.
  const prompt = text.trim();
  const unsettled = saved.unsettled ?? [];
  const [status, setStatus] = useState<
    { kind: "idle" | "sending" } | { kind: "rejected"; message: string }
  >({ kind: "idle" });
  const sending = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a request for a project the person left must not land in the one they opened
  useEffect(() => () => sending.current?.abort(), []);
  const warnOfSubstitute = useSubstituteWarning(t3Models);
  const shownModelName = useShownModelName(t3Models);
  function edit(change: SavedAsk) {
    save(change);
    if (status.kind === "rejected") setStatus({ kind: "idle" });
  }

  const recipient = saved.bot ?? bots.find((item) => item.name === "Chief") ?? bots[0];
  if (!recipient)
    return (
      <p className="text-muted-foreground text-sm">
        <T>This workspace has no bot to ask.</T>
      </p>
    );
  const bot = bots.find((item) => item.id === recipient.id);
  const botName = bot?.name ?? recipient.name;
  const offer = t3CodeModels(connections, t3Models, bot?.model ?? null);
  const { connected, models, notRunning, shared } = offer;
  const kept = saved.models?.[recipient.id];
  const picked = kept === undefined ? sentModel(unsettled, recipient.id, prompt) : kept;
  const byDefault = rakazoDefault(t3Models, bot, picked === null);
  const followed = picked ? null : byDefault;
  const pickerOffer = offerWithDefault(offer, byDefault);
  const nothingToPick = !pickerOffer.models.length && !pickerOffer.botDefault;
  // Without a report each bot starts on its own model. One that can't run stays named, never swapped.
  const wanted = picked ?? (followed ? followed.model : (bot?.model ?? null));
  const choice = picked ? keptPick(offer, picked) : followed ? null : offeredModel(offer, wanted);
  const request: AskRequest | null =
    bot && prompt && (choice || (followed && followed.state !== "unavailable"))
      ? {
          spaceId: workspace.id,
          projectId: project.id,
          botId: bot.id,
          prompt,
          model: choice && {
            provider: choice.provider,
            modelId: choice.modelId,
            thinkingLevel: choice.thinkingLevel,
            followBot: choice.followBot,
          },
        }
      : null;
  const replay = request && replayOf(unsettled, request);
  // Say when the connection enables models the picker leaves out, so a mismatch is never silent.
  const notReadyNote = connected && (notRunning > 0 || (!models.length && !shared));
  const busy = status.kind === "sending";
  const unanswered = replay !== null && !replay.answered && status.kind === "idle";

  async function ask() {
    if (!request || sending.current) return;
    const sent = replay ?? { request, clientNonce: `t3:${randomUUID()}` };
    // Until Rakazo answers, leaving the page counts as no answer.
    save({ unsettled: settleAsk(unsettled, sent, "failed") });
    const run = new AbortController();
    sending.current = run;
    setStatus({ kind: "sending" });
    const outcome = await askBot(
      visit.rakazo,
      sent.request,
      sent.clientNonce,
      t3Models,
      run.signal,
    ).catch(() => ({ kind: "failed" }) as const);
    if (run.signal.aborted) return;
    sending.current = null;
    save({ unsettled: settleAsk(unsettled, sent, outcome.kind) });
    if (outcome.kind === "failed") {
      setStatus({ kind: "idle" });
      return;
    }
    if (outcome.kind === "unavailable") {
      // The new read names the model as unavailable until another is picked.
      if (choice)
        setStatus({
          kind: "rejected",
          message: gt`Rakazo no longer offers ${{ model: modelName(t3Models, choice) }}.`,
        });
      onUnavailable();
      return;
    }
    if (outcome.kind === "refused") {
      setStatus({
        kind: "rejected",
        message: gt`Rakazo denied access to ${{ repository: project.name }}`,
      });
      // The new read ends the panel if the account lost more than this ask.
      onDenied();
      return;
    }
    if (outcome.kind === "rejected") {
      setStatus({ kind: "rejected", message: outcome.message });
      return;
    }
    save({ text: "" });
    setStatus({ kind: "idle" });
    if (choice) warnOfSubstitute(choice, outcome.substitute, offer);
    onCreated(outcome.taskId);
  }

  return (
    <form
      aria-label={gt`Ask ${{ bot: botName }}`}
      aria-busy={busy}
      className="my-5 grid grid-cols-1 gap-2 rounded-xl border bg-card p-3 wrap-anywhere"
      onSubmit={(event) => {
        event.preventDefault();
        void ask();
      }}
    >
      <Textarea
        aria-label={gt`Ask ${{ bot: botName }}`}
        placeholder={gt`What should ${{ bot: botName }} change in ${{ project: project.name }}?`}
        rows={2}
        value={text}
        readOnly={busy}
        onChange={(event) => {
          edit({ text: event.target.value, bot: { id: recipient.id, name: botName } });
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void ask();
          }
        }}
      />
      {unanswered && (
        <p role="alert" className="flex items-start gap-1.5 text-destructive-foreground text-sm">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <T>Rakazo didn't answer. A retry won't add a second task.</T>
        </p>
      )}
      {status.kind === "rejected" && (
        <p role="alert" className="flex items-start gap-1.5 text-destructive-foreground text-sm">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          {status.message}
        </p>
      )}
      {(!connected || notReadyNote || shared > 0) && (
        <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
          {connected ? (
            <>
              {notReadyNote &&
                (models.length || shared ? (
                  <T>
                    Some of the{" "}
                    <code>
                      <Var>{T3_CODE_CONNECTION}</Var>
                    </code>{" "}
                    connection's models aren't ready in T3 now.
                  </T>
                ) : (
                  <T>
                    None of the{" "}
                    <code>
                      <Var>{T3_CODE_CONNECTION}</Var>
                    </code>{" "}
                    connection's models are ready in T3 now.
                  </T>
                ))}
              {shared > 0 && (
                <T>
                  Some of the{" "}
                  <code>
                    <Var>{T3_CODE_CONNECTION}</Var>
                  </code>{" "}
                  connection's models are also enabled on another connection.
                </T>
              )}
            </>
          ) : (
            <T>
              Add a model connection named{" "}
              <code>
                <Var>{T3_CODE_CONNECTION}</Var>
              </code>{" "}
              in Rakazo to run <Var>{botName}</Var> on T3's models.
            </T>
          )}
          <a
            className="inline-flex items-center gap-1 underline"
            href={origin + "/app"}
            target="_blank"
            rel="noreferrer"
          >
            <T>Open Rakazo</T>
            <ArrowUpRightIcon className="size-3" />
          </a>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {(bots.length > 1 || !bot) && (
          <div className="w-full sm:w-40">
            <Select
              items={[
                ...bots.map((item) => ({ value: item.id, label: item.name })),
                ...(bot
                  ? []
                  : [{ value: recipient.id, label: gt`${{ bot: botName }} (Unavailable)` }]),
              ]}
              value={recipient.id}
              onValueChange={(botId) => {
                const next = bots.find((item) => item.id === botId);
                if (!busy && next) edit({ bot: { id: next.id, name: next.name } });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Bot`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup className="max-w-[calc(100vw-1rem)] wrap-anywhere">
                {bots.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        {bot &&
          nothingToPick &&
          followed &&
          (followed.model || followed.state === "unconfirmed") && (
            <span className="wrap-anywhere text-sm">{shownModelName(followed, botName)}</span>
          )}
        {bot && (
          <RakazoModelPicker
            // Another bot's models are another list, so an open picker never carries over.
            key={bot.id}
            t3Models={t3Models}
            offer={pickerOffer}
            botName={botName}
            value={followed ?? { model: wanted, state: "unavailable" }}
            current={
              followed?.state === "runs" && followed.model
                ? { ...followed.model, followBot: true }
                : choice
            }
            disabled={busy}
            size="sm"
            popupAlign="start"
            // The prompt and the bot above stay in view while picking.
            popupSide="bottom"
            labelFor={(model) => gt`Model for ${{ bot: botName }}: ${{ model }}`}
            onPick={(pick) => {
              const next = byDefault && pick.followBot ? null : pick;
              edit({ models: { ...saved.models, [bot.id]: next } });
            }}
          />
        )}
        <Button
          type="submit"
          size="sm"
          className="ms-auto min-w-0 shrink"
          aria-disabled={!request || busy || undefined}
        >
          {busy ? (
            <>
              <Spinner />
              <T>Asking…</T>
            </>
          ) : unanswered ? (
            <T>Try again</T>
          ) : (
            <span className="truncate">{gt`Ask ${{ bot: botName }}`}</span>
          )}
        </Button>
      </div>
    </form>
  );
}
