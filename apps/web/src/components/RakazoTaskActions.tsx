import type { Detail, rakazoClient, TaskRun } from "@t3tools/client-runtime/rakazo";
import {
  runTaskAction,
  stillOffered,
  taskActions,
  type RecoverRequest,
  type TaskActionOutcome,
  type TaskRequest,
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
import { randomUUID } from "../lib/utils";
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
  request: TaskRequest;
  status: { kind: "sending" | "failed" } | TaskActionOutcome;
};

/** Kept by the page, so an answer that comes while another task is open still shows on its own. */
export function useRakazoTaskActions(
  client: ReturnType<typeof rakazoClient> | undefined,
  onAnswered: () => void,
) {
  const gt = useGT();
  const [attempts, setAttempts] = useState<ReadonlyArray<Attempt>>([]);
  const inFlight = useRef(new Map<string, AbortController>());
  return {
    attempts,
    isSending: (taskId: string | undefined) =>
      attempts.some(
        ({ request, status }) => request.taskId === taskId && status.kind === "sending",
      ),
    drop() {
      for (const run of inFlight.current.values()) run.abort();
      inFlight.current.clear();
      setAttempts([]);
    },
    send(spaceId: string, request: TaskRequest) {
      // Stop never waits for another action's answer.
      const slot = request.taskId + (request.kind === "stop" ? ":stop" : "");
      if (!client || inFlight.current.has(slot)) return;
      const run = new AbortController();
      inFlight.current.set(slot, run);
      setAttempts((shown) => [
        ...shown.filter(
          (attempt) =>
            attempt.request.taskId !== request.taskId || attempt.status.kind === "sending",
        ),
        { request, status: { kind: "sending" } },
      ]);
      void runTaskAction(client, spaceId, request, run.signal)
        .catch(() => ({ kind: "failed" }) as const)
        .then((status) => {
          if (inFlight.current.get(slot) !== run) return;
          inFlight.current.delete(slot);
          setAttempts((shown) =>
            shown.map((attempt) => (attempt.request === request ? { request, status } : attempt)),
          );
          if (status.kind === "failed") return;
          if (request.kind === "stop" && status.kind === "done")
            toastManager.add({ type: "success", title: gt`Run stopped` });
          onAnswered();
        });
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

export function RakazoTaskActions({
  controls,
  spaceId,
  projectName,
  botName,
  detail,
  run,
  writing,
  outdated,
}: {
  controls: ReturnType<typeof useRakazoTaskActions>;
  spaceId: string;
  projectName: string;
  botName: string;
  detail: Detail;
  run: TaskRun | null;
  writing: boolean;
  outdated: boolean;
}) {
  const gt = useGT();
  const reasonId = useId();
  const [confirming, setConfirming] = useState<TaskRequest | null>(null);
  const actions = taskActions(detail, run);
  const { stop, retry, recover, checks, undo } = actions;
  const attempts = controls.attempts.filter(
    ({ request }) =>
      request.taskId === detail.id &&
      (!("candidateId" in request) || request.candidateId === detail.activeCandidateId),
  );
  const sent = attempts.find(
    ({ request, status }) => request.kind !== "stop" && status.kind === "sending",
  )?.request;
  const stopping = attempts.some(
    ({ request, status }) => request.kind === "stop" && status.kind === "sending",
  );
  const waiting = writing || outdated || (recover?.waiting ?? false);
  const held =
    !sent &&
    !stopping &&
    (writing || recover?.waiting) &&
    Boolean(retry ?? recover ?? checks ?? undo);
  const shared = { waiting, reasonId: held ? reasonId : undefined };
  const send = (request: TaskRequest) => controls.send(spaceId, request);
  const isRecovering = (action: RecoverRequest["action"]) =>
    sent?.kind === "recover" && sent.action === action;
  const isRerunning = (checkName: string) =>
    sent?.kind === "checks" && sent.runs.length === 1 && sent.runs[0]?.checkName === checkName;
  const rerunning = checks?.again.some(({ checkName }) => isRerunning(checkName)) ?? false;

  function askToUndo() {
    if (!undo) return;
    // Rakazo keeps the key of an undo it refused, so only an unanswered one is repeated.
    const unanswered = attempts.find(
      ({ request, status }) => request.kind === "undo" && status.kind === "failed",
    );
    const { taskId, candidateId } = undo;
    setConfirming(
      unanswered?.request ?? {
        kind: "undo",
        taskId,
        candidateId,
        operationKey: `undo:${randomUUID()}`,
      },
    );
  }

  function failureOf({ request, status }: Attempt) {
    switch (status.kind) {
      case "failed":
        return stillOffered(actions, request)
          ? gt`Rakazo didn't answer. A retry repeats the same request.`
          : null;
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
  const failures = attempts.flatMap((attempt) => {
    const message = failureOf(attempt);
    return message === null ? [] : [{ kind: attempt.request.kind, message }];
  });

  const undoLabels = {
    present: gt`Undo acceptance`,
    moved: gt`Undo acceptance`,
    gone: gt`Clear acceptance`,
    leftover: gt`Remove branch`,
  };
  const confirmed = confirming && stillOffered(actions, confirming) ? confirming : null;
  const undoing = undo && confirmed?.kind === "undo" ? undo : null;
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
      {detail.phase === "stopped" && (
        <p className="wrap-anywhere text-muted-foreground text-sm">
          {gt`${{ bot: botName }} has stopped. Its work so far is kept. Send it a message to go on.`}
        </p>
      )}
      {failures.map(({ kind, message }) => (
        <Notice key={kind} tone="error">
          {message}
        </Notice>
      ))}
      {held && (
        <p id={reasonId} className="text-muted-foreground text-sm">
          <T>Available when the current work ends.</T>
        </p>
      )}
      {(stop || stopping || retry || recover || checks || undo || sent) && (
        <div className="flex flex-wrap justify-end gap-2">
          {recover && (
            <ActionButton
              {...shared}
              destructive
              label={<T>Start over…</T>}
              busyLabel={<T>Starting over…</T>}
              sending={isRecovering("reset_to_base")}
              onPress={() => setConfirming(recover.startOver)}
            />
          )}
          {recover?.keepEdits && (
            <ActionButton
              {...shared}
              label={<T>Keep these edits</T>}
              busyLabel={<T>Keeping edits…</T>}
              sending={isRecovering("capture_drift")}
              onPress={() => recover.keepEdits && send(recover.keepEdits)}
            />
          )}
          {recover?.resume && (
            <ActionButton
              {...shared}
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
              onPress={askToUndo}
            />
          )}
          {checks?.again.map(({ checkName, request }) => (
            <ActionButton
              {...shared}
              key={checkName}
              icon={<RotateCcwIcon />}
              label={gt`Run ${{ check: checkName }} again`}
              busyLabel={<T>Running checks…</T>}
              sending={isRerunning(checkName)}
              onPress={() => send(request)}
            />
          ))}
          {(checks?.pending || (sent?.kind === "checks" && !rerunning)) && (
            <ActionButton
              {...shared}
              icon={<PlayIcon />}
              label={<T>Run checks</T>}
              busyLabel={<T>Running checks…</T>}
              sending={sent?.kind === "checks" && !rerunning}
              onPress={() => checks?.pending && send(checks.pending)}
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
              waiting={false}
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
        open={confirmed !== null}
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
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirming(null);
                if (confirmed) send(confirmed);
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
