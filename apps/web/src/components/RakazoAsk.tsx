import {
  askBot,
  t3CodeModels,
  T3_CODE_CONNECTION,
  type AskRequest,
  type LiveT3,
  type ModelConnections,
  type rakazoClient,
  type workspaceBots,
} from "@t3tools/client-runtime/rakazo";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon, CircleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePrimarySettings } from "../hooks/useSettings";
import { randomUUID } from "../lib/utils";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import { liveT3Models } from "./RakazoAsk.logic";
import { Button } from "./ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { Spinner } from "./ui/spinner";
import { Textarea } from "./ui/textarea";
import { toastManager } from "./ui/toast";

type Bot = ReturnType<typeof workspaceBots>[number];

// Each workspace and project keeps its own draft and its own unanswered request.
const drafts = new Map<string, string>();
const unanswered = new Map<string, { request: AskRequest; clientNonce: string }>();

export function forgetAsks() {
  drafts.clear();
  unanswered.clear();
}

function sameRequest(left: AskRequest, right: AskRequest) {
  return (
    left.spaceId === right.spaceId &&
    left.projectId === right.projectId &&
    left.botId === right.botId &&
    left.prompt === right.prompt &&
    left.model.provider === right.model.provider &&
    left.model.modelId === right.model.modelId
  );
}

/** The models this T3's own providers can run now. */
export function useLiveT3Models() {
  const environmentId = usePrimaryEnvironmentId();
  const providersByEnvironment = useEnvironmentProviders();
  const settings = usePrimarySettings();
  return liveT3Models((environmentId && providersByEnvironment.get(environmentId)) || [], settings);
}

export function RakazoAsk({
  client,
  origin,
  workspace,
  project,
  bots,
  connections,
  t3Models,
  onCreated,
  onDenied,
}: {
  client: NonNullable<ReturnType<typeof rakazoClient>>;
  origin: string;
  workspace: { id: string };
  project: { id: string; name: string };
  bots: ReadonlyArray<Bot>;
  connections: ModelConnections | null;
  t3Models: LiveT3;
  onCreated: (taskId: string) => void;
  onDenied: () => void;
}) {
  const gt = useGT();
  const draftKey = workspace.id + "\n" + project.id;
  const [text, setText] = useState(() => drafts.get(draftKey) ?? "");
  const [pickedBotId, setBotId] = useState<string | null>(null);
  const [pickedModel, setModel] = useState<string | null>(null);
  const [status, setStatus] = useState<
    { kind: "idle" | "sending" | "failed" } | { kind: "rejected"; message: string }
  >({ kind: "idle" });
  const sending = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a request for a project the person left must not land in the one they opened
  useEffect(() => () => sending.current?.abort(), []);

  const bot =
    bots.find((item) => item.id === pickedBotId) ??
    bots.find((item) => item.name === "Chief") ??
    bots[0];
  if (!bot)
    return (
      <p className="text-muted-foreground text-sm">
        <T>This workspace has no bot to ask.</T>
      </p>
    );
  const { connected, models, botChoice, botDefault, notRunning, shared } = t3CodeModels(
    connections,
    t3Models,
    bot.model,
  );
  const keyOf = (model: { provider: string; modelId: string }) =>
    model.provider + "::" + model.modelId;
  // T3's models come first; a bot default T3 has nothing to do with comes last.
  const choices = [
    ...models,
    ...(botDefault
      ? [
          {
            ...botDefault,
            label: gt`${{ bot: bot.name }} default · ${{ model: botDefault.modelId }}`,
          },
        ]
      : []),
  ].map((model) => ({ ...model, key: keyOf(model) }));
  const choice =
    choices.find((item) => item.key === pickedModel) ??
    choices.find((item) => botChoice && item.key === keyOf(botChoice)) ??
    choices[0];
  // Say when the connection enables models the picker leaves out, so a mismatch is never silent.
  const notReadyNote = connected && (notRunning > 0 || (!models.length && !shared));
  const busy = status.kind === "sending";
  const ready = Boolean(choice && text.trim()) && !busy;

  async function ask() {
    if (!bot || !choice || !text.trim() || sending.current) return;
    const request: AskRequest = {
      spaceId: workspace.id,
      projectId: project.id,
      botId: bot.id,
      prompt: text,
      model: { provider: choice.provider, modelId: choice.modelId },
    };
    const previous = unanswered.get(draftKey);
    const clientNonce =
      previous && sameRequest(previous.request, request)
        ? previous.clientNonce
        : `t3:${randomUUID()}`;
    unanswered.set(draftKey, { request, clientNonce });
    const run = new AbortController();
    sending.current = run;
    setStatus({ kind: "sending" });
    try {
      const outcome = await askBot(client, request, clientNonce, run.signal);
      if (run.signal.aborted) return;
      unanswered.delete(draftKey);
      if (outcome.kind === "refused") {
        setStatus({ kind: "idle" });
        onDenied();
        return;
      }
      if (outcome.kind === "rejected") {
        setStatus({ kind: "rejected", message: outcome.message });
        return;
      }
      drafts.delete(draftKey);
      setText("");
      setStatus({ kind: "idle" });
      const runs = outcome.substitute;
      // Only a model on the picker is named, so a raw T3 model id never reaches the screen.
      const runsLabel =
        runs &&
        choices.find((item) => item.provider === runs.provider && item.modelId === runs.modelId)
          ?.label;
      if (runs)
        toastManager.add({
          type: "warning",
          title: runsLabel
            ? gt`Rakazo runs ${{ model: runsLabel }}, not ${{ chosen: choice.label }}`
            : gt`Rakazo didn't keep ${{ chosen: choice.label }} for this task`,
        });
      onCreated(outcome.taskId);
    } catch {
      if (!run.signal.aborted) setStatus({ kind: "failed" });
    } finally {
      if (sending.current === run) sending.current = null;
    }
  }

  return (
    <form
      aria-label={gt`Ask ${{ bot: bot.name }}`}
      aria-busy={busy}
      className="my-5 grid gap-2 rounded-xl border bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void ask();
      }}
    >
      <Textarea
        aria-label={gt`Ask ${{ bot: bot.name }}`}
        placeholder={gt`What should ${{ bot: bot.name }} change in ${{ project: project.name }}?`}
        rows={2}
        value={text}
        readOnly={busy}
        onChange={(event) => {
          setText(event.target.value);
          drafts.set(draftKey, event.target.value);
          if (status.kind === "rejected") setStatus({ kind: "idle" });
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void ask();
          }
        }}
      />
      {status.kind === "failed" && (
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
              in Rakazo to run <Var>{bot.name}</Var> on T3's models.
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
        {bots.length > 1 && (
          <div className="w-full sm:w-40">
            <Select
              items={bots.map((item) => ({ value: item.id, label: item.name }))}
              value={bot.id}
              onValueChange={(botId) => {
                if (busy || !botId) return;
                setBotId(botId);
                setModel(null);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Bot`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {bots.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        {choice && (
          <div className="w-full min-w-0 sm:w-72">
            <Select
              items={choices.map((item) => ({ value: item.key, label: item.label }))}
              value={choice.key}
              onValueChange={(key) => {
                if (!busy && key) setModel(key);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Model`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {choices.map((item) => (
                  <SelectItem key={item.key} value={item.key}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        <Button type="submit" size="sm" className="ms-auto" aria-disabled={!ready || undefined}>
          {busy ? (
            <>
              <Spinner />
              <T>Asking…</T>
            </>
          ) : status.kind === "failed" ? (
            <T>Try again</T>
          ) : (
            gt`Ask ${{ bot: bot.name }}`
          )}
        </Button>
      </div>
    </form>
  );
}
