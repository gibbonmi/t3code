import type { Detail, rakazoClient, RakazoTask } from "@t3tools/client-runtime/rakazo";
import type { TaskRun } from "@t3tools/client-runtime/rakazo-chat";
import {
  runTaskAction,
  stillOffered,
  taskActions,
  withdrawal,
  type Confirmation,
  type RecoverOffer,
  type TaskActions,
  type TaskActionOutcome,
  type TaskOffer,
} from "@t3tools/client-runtime/rakazo-task-actions";
import { T, useGT } from "gt-react";
import {
  CircleAlertIcon,
  CircleStopIcon,
  PlayIcon,
  RotateCcwIcon,
  StepForwardIcon,
  Undo2Icon,
} from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { randomUUID } from "../lib/utils";
import { replyKeyOf, type RakazoVisit } from "./RakazoVisit";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";
import { toastManager } from "./ui/toast";

type Attempt = {
  request: TaskOffer;
  key: string;
  /** The task as last read before the answer came. */
  read: Detail;
  status: { kind: "sending" | "failed" } | TaskActionOutcome;
  sinceAnswer: "unread" | "stillOffered" | { withdrawnIn: string };
};

function stageOf({
  phase,
  workspaceGeneration,
  activePlanVersion,
}: Pick<RakazoTask, "phase" | "workspaceGeneration" | "activePlanVersion">) {
  return JSON.stringify([phase, workspaceGeneration, activePlanVersion]);
}

export function useRakazoTaskActions(
  client: ReturnType<typeof rakazoClient> | undefined,
  onAnswered: () => void,
) {
  const gt = useGT();
  const [attempts, setAttempts] = useState<ReadonlyArray<Attempt>>([]);
  const inFlight = useRef(new Map<string, AbortController>());
  return {
    attempts,
    isSending: (taskId: string | undefined, kinds?: ReadonlySet<TaskOffer["kind"]>) =>
      attempts.some(
        ({ request, status }) =>
          request.taskId === taskId &&
          status.kind === "sending" &&
          (!kinds || kinds.has(request.kind)),
      ),
    /**
     * Forgets every answer, and every lost request, about a state the task has left. A refusal that
     * found the task already gone from that state stays until the task moves on again, or the next
     * read would hide its reason.
     */
    settle(rows: ReadonlyArray<RakazoTask>, detail: Detail | null, actions: TaskActions | null) {
      const current = attempts.flatMap((attempt): ReadonlyArray<Attempt> => {
        const { request, read, status, sinceAnswer } = attempt;
        const open = detail?.id === request.taskId ? detail : null;
        if (typeof sinceAnswer === "object") {
          const seen = open ?? rows.find((row) => row.id === request.taskId);
          return !seen || sinceAnswer.withdrawnIn === stageOf(seen) ? [attempt] : [];
        }
        if (!open || !actions) return [attempt];
        if (status.kind === "sending")
          return [read === open ? attempt : { ...attempt, read: open }];
        const lostWhileAnotherRuns =
          open.phase === "checking" && request.kind === "check" && status.kind === "failed";
        if (lostWhileAnotherRuns || stillOffered(actions, request))
          return [
            read === open || sinceAnswer === "stillOffered"
              ? attempt
              : { ...attempt, sinceAnswer: "stillOffered" },
          ];
        return status.kind === "rejected" && sinceAnswer === "unread"
          ? [{ ...attempt, sinceAnswer: { withdrawnIn: stageOf(open) } }]
          : [];
      });
      if (
        current.length !== attempts.length ||
        current.some((attempt, index) => attempt !== attempts[index])
      )
        setAttempts(current);
    },
    drop() {
      for (const run of inFlight.current.values()) run.abort();
      inFlight.current.clear();
      setAttempts([]);
    },
    send(spaceId: string, read: Detail, requests: ReadonlyArray<TaskOffer>) {
      const [first] = requests;
      if (!client || !first) return;
      const { taskId } = first;
      const slot = taskId + (first.kind === "stop" ? ":stop" : "");
      if (inFlight.current.has(slot)) return;
      const run = new AbortController();
      inFlight.current.set(slot, run);
      const isLost = (attempt: Attempt, { seen }: TaskOffer) =>
        attempt.request.seen === seen && attempt.status.kind === "failed";
      const sending = requests.map((request) => ({
        request,
        key: attempts.find((attempt) => isLost(attempt, request))?.key ?? randomUUID(),
        read,
        status: { kind: "sending" } as const,
        sinceAnswer: "unread" as const,
      }));
      setAttempts((shown) => [
        ...shown.filter(
          (attempt) =>
            attempt.request.taskId !== taskId ||
            attempt.status.kind === "sending" ||
            (attempt.status.kind === "failed" &&
              !requests.some((request) => isLost(attempt, request))),
        ),
        ...sending,
      ]);
      void (async () => {
        for (const { request, key } of sending) {
          const status = await runTaskAction(client, spaceId, request, key, run.signal).catch(
            () => ({ kind: "failed" }) as const,
          );
          if (inFlight.current.get(slot) !== run) return;
          const ended = status.kind !== "done" || request === requests.at(-1);
          setAttempts((shown) =>
            shown.flatMap((attempt) => {
              if (attempt.request === request) return [{ ...attempt, status }];
              const unsent =
                ended && attempt.status.kind === "sending" && requests.includes(attempt.request);
              return unsent ? [] : [attempt];
            }),
          );
          if (!ended) continue;
          inFlight.current.delete(slot);
          if (request.kind === "stop" && status.kind === "done")
            toastManager.add({ type: "success", title: gt`Run stopped` });
          onAnswered();
          return;
        }
      })();
    },
  };
}

function ActionButton({
  icon,
  label,
  busyLabel,
  sending,
  waiting,
  reasonId,
  destructive = false,
  onPress,
}: {
  icon?: ReactNode;
  label: ReactNode;
  busyLabel: ReactNode;
  sending: boolean;
  waiting: boolean;
  reasonId?: string | undefined;
  destructive?: boolean;
  onPress: () => void;
}) {
  return (
    <Button
      size="sm"
      variant={destructive ? "destructive-outline" : "outline"}
      aria-disabled={waiting || sending || undefined}
      aria-describedby={reasonId}
      onClick={() => {
        if (!waiting && !sending) onPress();
      }}
    >
      {sending ? (
        <>
          <Spinner />
          {busyLabel}
        </>
      ) : (
        <>
          {icon}
          {label}
        </>
      )}
    </Button>
  );
}

function Notice({ tone, children }: { tone: "error" | "warning"; children: ReactNode }) {
  return (
    <p
      role={tone === "error" ? "alert" : undefined}
      className={
        tone === "error"
          ? "flex items-start gap-1.5 text-destructive-foreground text-sm"
          : "flex items-start gap-1.5 text-sm text-warning-foreground"
      }
    >
      <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

/** From the moment a message is sent until the page has read the turn it starts. */
function useMessaging(visit: RakazoVisit, spaceId: string, detail: Detail) {
  const message = useStore(
    visit.replies,
    (replies) => replies[replyKeyOf(spaceId, detail.id)]?.send?.status.kind,
  );
  const [messagedOn, setMessagedOn] = useState<Detail | null>(null);
  if (message === "sending" && messagedOn !== detail) setMessagedOn(detail);
  const wasLost = message === "failed";
  return !wasLost && messagedOn === detail;
}

export function RakazoTaskActions({
  visit,
  controls,
  spaceId,
  projectName,
  botName,
  detail,
  run,
  starting,
  writing,
  outdated,
  unreachable,
}: {
  visit: RakazoVisit;
  controls: ReturnType<typeof useRakazoTaskActions>;
  spaceId: string;
  projectName: string;
  botName: string;
  detail: Detail;
  run: TaskRun | null;
  starting: boolean;
  writing: boolean;
  outdated: boolean;
  unreachable: boolean;
}) {
  const gt = useGT();
  const reasonId = useId();
  const confirmReasonId = useId();
  const [confirming, setConfirming] = useState<Confirmation | null>(null);
  const [withdrawn, setWithdrawn] = useState<ReturnType<typeof withdrawal>>(null);
  const actions = taskActions(detail, run);
  const { stop, retry, recover, checks, undo } = actions;
  const lapsed = confirming && withdrawal(actions, detail, confirming);
  if (lapsed) {
    setConfirming(null);
    setWithdrawn(lapsed);
  }
  const attempts = controls.attempts.filter(({ request }) => request.taskId === detail.id);
  const sent = attempts.find(
    ({ request, status }) => request.kind !== "stop" && status.kind === "sending",
  )?.request;
  const stopping = attempts.some(
    ({ request, status }) => request.kind === "stop" && status.kind === "sending",
  );
  // Any answer, or none, may have changed the task, so the next action waits for the next read.
  const unread = attempts.some(({ read, status }) => status.kind !== "sending" && read === detail);
  const busy = writing || (recover?.waiting ?? false);
  const waiting = busy || outdated || unread || unreachable;
  const messaging = useMessaging(visit, spaceId, detail);
  const held =
    !sent &&
    !stopping &&
    (busy ? Boolean(retry ?? recover ?? checks ?? undo) : messaging && Boolean(recover ?? checks));
  const shared = { waiting, reasonId: held && busy ? reasonId : undefined };
  const turnShared = { waiting: waiting || messaging, reasonId: held ? reasonId : undefined };
  const send = (...requests: ReadonlyArray<TaskOffer>) => {
    setWithdrawn(null);
    controls.send(spaceId, detail, requests);
  };
  const confirm = (request: TaskOffer) => {
    setWithdrawn(null);
    setConfirming({ request, read: detail });
  };
  const isRecovering = (action: RecoverOffer["action"]) =>
    sent?.kind === "recover" && sent.action === action;
  const isRerunning = (checkName: string) => sent?.kind === "check" && sent.checkName === checkName;
  const rerunning = checks?.again.some(({ checkName }) => isRerunning(checkName)) ?? false;

  function failureOf({ request, status }: Attempt) {
    switch (status.kind) {
      case "failed":
        return request.kind === "stop"
          ? gt`Rakazo didn't answer, so this run may still be going.`
          : gt`Rakazo didn't answer. A retry repeats the same request.`;
      case "rejected":
        return status.message;
      case "refused":
        return gt`Rakazo denied access to ${{ repository: projectName }}`;
      case "unchanged":
        return gt`Rakazo didn't undo this. Check the branch before you undo again.`;
      default:
        return null;
    }
  }
  const failures = new Set(attempts.flatMap((attempt) => failureOf(attempt) ?? []));

  const undoLabels = {
    present: gt`Undo acceptance`,
    moved: gt`Undo acceptance`,
    gone: gt`Clear acceptance`,
    leftover: gt`Remove branch`,
  };
  const undoing = confirming?.request.kind === "undo" ? confirming.request : null;
  const confirmWaiting = undoing ? waiting : turnShared.waiting;
  const confirmLabel = undoing ? undoLabels[undoing.state] : gt`Start over`;
  function undoConsequence(state: keyof typeof undoLabels, branch: string) {
    switch (state) {
      case "present":
        return gt`Rakazo deletes the branch ${{ branch }}. The change stays here, and you can accept it again.`;
      case "moved":
        return gt`The branch ${{ branch }} moved since you accepted, so Rakazo leaves it in place. Delete it yourself first if you no longer want it.`;
      case "gone":
        return gt`The branch ${{ branch }} is already gone. The change stays here, and you can accept it again.`;
      case "leftover":
        return gt`Rakazo deletes the branch ${{ branch }}. The change stays here.`;
    }
  }

  return (
    <div className="grid gap-2 empty:hidden">
      {retry?.error && <Notice tone="error">{retry.error}</Notice>}
      {recover && (
        <Notice tone="warning">
          {recover.interrupted ? (
            <T>A write stopped partway.</T>
          ) : (
            <T>Files changed outside the agent.</T>
          )}
        </Notice>
      )}
      {undo?.state === "leftover" && (
        <Notice tone="warning">
          {gt`The branch ${{ branch: undo.branch }} still exists in the repository.`}
        </Notice>
      )}
      {undo?.state === "moved" && (
        <Notice tone="warning">
          {gt`The branch ${{ branch: undo.branch }} moved since you accepted.`}
        </Notice>
      )}
      {detail.phase === "stopped" && !starting && (
        <p className="wrap-anywhere text-muted-foreground text-sm">
          {gt`${{ bot: botName }} has stopped. Its work so far is kept. Send it a message to go on.`}
        </p>
      )}
      {[...failures].map((message) => (
        <Notice key={message} tone="error">
          {message}
        </Notice>
      ))}
      {withdrawn && (
        <Notice tone="error">
          {withdrawn === "changed" ? (
            <T>The task changed, so nothing was sent. Check it, then choose again.</T>
          ) : (
            <T>
              Rakazo can't tell whether the files changed, so nothing was sent. Check the task, then
              choose again.
            </T>
          )}
        </Notice>
      )}
      {held && (
        <p id={reasonId} className="text-muted-foreground text-sm">
          <T>Available when the current work ends.</T>
        </p>
      )}
      {(stop || stopping || retry || recover || checks || undo || sent) && (
        <div className="flex flex-wrap justify-end gap-2">
          {recover && (
            <ActionButton
              {...turnShared}
              destructive
              label={<T>Start over…</T>}
              busyLabel={<T>Starting over…</T>}
              sending={isRecovering("reset_to_base")}
              onPress={() => confirm(recover.startOver)}
            />
          )}
          {recover?.keepEdits && (
            <ActionButton
              {...turnShared}
              label={<T>Keep these edits</T>}
              busyLabel={<T>Keeping edits…</T>}
              sending={isRecovering("capture_drift")}
              onPress={() => recover.keepEdits && send(recover.keepEdits)}
            />
          )}
          {recover?.resume && (
            <ActionButton
              {...turnShared}
              icon={<StepForwardIcon />}
              label={<T>Resume</T>}
              busyLabel={<T>Resuming…</T>}
              sending={isRecovering("clear_interruption")}
              onPress={() => recover.resume && send(recover.resume)}
            />
          )}
          {(undo || sent?.kind === "undo") && (
            <ActionButton
              {...shared}
              icon={<Undo2Icon />}
              label={undo && undoLabels[undo.state]}
              busyLabel={<T>Undoing…</T>}
              sending={sent?.kind === "undo"}
              onPress={() => undo && confirm(undo)}
            />
          )}
          {checks?.again.map((request) => (
            <ActionButton
              {...turnShared}
              key={request.checkName}
              icon={<RotateCcwIcon />}
              label={gt`Run ${{ check: request.checkName }} again`}
              busyLabel={<T>Running checks…</T>}
              sending={isRerunning(request.checkName)}
              onPress={() => send(request)}
            />
          ))}
          {(checks?.pending.length || (sent?.kind === "check" && !rerunning)) && (
            <ActionButton
              {...turnShared}
              icon={<PlayIcon />}
              label={<T>Run checks</T>}
              busyLabel={<T>Running checks…</T>}
              sending={sent?.kind === "check" && !rerunning}
              onPress={() => checks && send(...checks.pending)}
            />
          )}
          {(retry || sent?.kind === "retry") && (
            <ActionButton
              {...shared}
              icon={<RotateCcwIcon />}
              label={<T>Retry run</T>}
              busyLabel={<T>Retrying…</T>}
              sending={sent?.kind === "retry"}
              onPress={() => retry && send(retry.request)}
            />
          )}
          {(stop || stopping) && (
            <ActionButton
              waiting={unread || unreachable}
              icon={<CircleStopIcon />}
              label={<T>Stop run</T>}
              busyLabel={<T>Stopping…</T>}
              sending={stopping}
              onPress={() => stop && send(stop)}
            />
          )}
        </div>
      )}
      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {!undoing
                ? gt`Start over from ${{ branch: detail.baseRef }}?`
                : undoing.state === "leftover"
                  ? gt`Remove this branch?`
                  : gt`Undo accepting this change?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {undoing
                ? undoConsequence(undoing.state, undoing.branch)
                : gt`Everything changed in this task's worktree is discarded, and the plan needs approving again.`}
            </AlertDialogDescription>
            {confirmWaiting && (
              <p id={confirmReasonId} className="text-muted-foreground text-sm">
                {held ? <T>Available when the current work ends.</T> : <T>Updating…</T>}
              </p>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              aria-disabled={confirmWaiting || undefined}
              aria-describedby={confirmWaiting ? confirmReasonId : undefined}
              onClick={() => {
                if (confirmWaiting || !confirming) return;
                setConfirming(null);
                send(confirming.request);
              }}
            >
              {confirmLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
