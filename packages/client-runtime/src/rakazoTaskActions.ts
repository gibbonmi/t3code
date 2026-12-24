import {
  branchName,
  decodeDetail,
  missingGrants,
  recovering,
  refusal,
  type Detail,
  type PlanApproval,
  type PlannedEvidence,
  type RecoveryAction,
  type Router,
} from "./rakazo.ts";
import { hasGoAhead, type TaskChat, type TaskRun } from "./rakazoChat.ts";

const TURN_BY_PHASE: Readonly<Record<string, "agent" | "you" | "closed">> = {
  new: "you",
  planning: "agent",
  plan_ready: "you",
  working: "agent",
  asking: "you",
  stopped: "you",
  changed: "you",
  checking: "agent",
  check_failed: "you",
  check_interrupted: "you",
  verified: "you",
  accepted: "closed",
  failed: "you",
  interrupted: "you",
  drifted: "you",
};

/** Whether a read shows what an approval's go-ahead did, so nothing waits for its reply any more. */
export function showsGoAhead(
  { detail, runIsOpen }: Pick<PlannedEvidence, "detail" | "runIsOpen">,
  chat: TaskChat,
  approval: PlanApproval,
) {
  // The chat was read after the go-ahead opened its run, and the task before.
  if (detail.phase === "stopped" && runIsOpen) return false;
  return !approval.besideQuestion && hasGoAhead(chat, approval);
}

/** `landed` is an approval Rakazo has taken, which a read that began before it still offers. */
function stillOffersLanded(approval: PlanApproval | null, landed: PlanApproval | null) {
  return (
    approval !== null &&
    approval.taskId === landed?.taskId &&
    approval.continueNonce === landed.continueNonce
  );
}

/**
 * The statuses that read as "starting", because of what the person did since the read. The list is
 * read before the open task, so a task's row can have one of these before the task itself does.
 */
export function startingStatuses(
  approval: PlanApproval | null,
  landed: PlanApproval | null,
  sinceRead: { goAheadSent: boolean; questionsAnswered: boolean },
): ReadonlySet<string> {
  const statuses = new Set<string>();
  if (sinceRead.questionsAnswered) statuses.add("asking");
  if (stillOffersLanded(approval, landed) && !landed?.besideQuestion) statuses.add("plan_ready");
  // Rakazo calls a task stopped from the moment its grant lands until the go-ahead opens a run.
  if (sinceRead.goAheadSent) statuses.add("stopped");
  return statuses;
}

export function planStanding(
  {
    approval,
    detail,
    planApproved,
    runIsOpen,
  }: Pick<PlannedEvidence, "approval" | "detail" | "planApproved" | "runIsOpen">,
  landed: PlanApproval | null,
  starting: ReadonlySet<string>,
) {
  const stillRead = stillOffersLanded(approval, landed);
  if (stillRead || planApproved) {
    if (starting.has(detail.phase)) return { kind: "starting" } as const;
    if (detail.phase === "asking") return { kind: "needs_answer" } as const;
  }
  if (stillRead) return null;
  return approval && (approval.besideQuestion || !runIsOpen)
    ? ({ kind: "offered", approval } as const)
    : null;
}

type Grants = ReturnType<typeof missingGrants>["grants"];
type CandidateTarget = { taskId: string; candidateId: string };
type AcceptedBranch = {
  branch: string;
  state: "present" | "moved" | "gone" | "leftover";
};
type StopTarget = { kind: "stop"; taskId: string; runId: string | null };
type RetryTarget = { kind: "retry"; taskId: string; runId: string };
type RecoverTarget = {
  kind: "recover";
  taskId: string;
  action: RecoveryAction;
  operationKey: string;
  version: number;
};
type CheckTarget = CandidateTarget & {
  kind: "check";
  planVersion: number;
  workspaceGeneration: number;
  missingGrants: Grants;
  checkName: string;
};
type UndoTarget = CandidateTarget & AcceptedBranch & { kind: "undo"; acceptedAt: string | null };
type TaskTarget = StopTarget | RetryTarget | RecoverTarget | CheckTarget | UndoTarget;
/** An action on the state `seen` names. Once the task has left that state, it is never sent. */
type Offer<Target extends TaskTarget> = Target & { seen: string };
export type TaskOffer = Offer<TaskTarget>;
export type RecoverOffer = Offer<RecoverTarget>;

function lastCheck(detail: Detail, candidateId: string, checkName: string) {
  return detail.checks
    .filter((check) => check.checkName === checkName && check.candidateId === candidateId)
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
    .at(0);
}

/** The facts that say which state an action is about, as the person sees them. */
function stateSeen(detail: Detail, target: TaskTarget) {
  switch (target.kind) {
    case "stop":
    case "retry":
      return [target.runId];
    case "recover": {
      const { driftDetected, interrupted, currentTreeDigest } = detail.reconciliation;
      // Files that change outside the agent move the digest but not the version.
      return [
        target.action,
        detail.workspaceGeneration,
        detail.version,
        driftDetected,
        interrupted,
        currentTreeDigest,
      ];
    }
    case "check":
      return [
        target.candidateId,
        target.planVersion,
        target.workspaceGeneration,
        target.checkName,
        lastCheck(detail, target.candidateId, target.checkName)?.createdAt,
      ];
    case "undo": {
      const { acceptedAt, acceptedCommit } = detail.activeCandidate ?? {};
      return [target.candidateId, acceptedAt, acceptedCommit, target.state];
    }
  }
}

type MakeOffer = <Target extends TaskTarget>(target: Target) => Offer<Target>;

function recovery(detail: Detail, agentHasTurn: boolean, offer: MakeOffer) {
  const { driftDetected, interrupted } = detail.reconciliation;
  const offerTo = (action: RecoveryAction) =>
    offer({
      kind: "recover",
      taskId: detail.id,
      action,
      // Rakazo resets once per key, so two requests to start over can't also discard the fresh start.
      operationKey:
        action === "reset_to_base"
          ? `recover:${action}:g${detail.workspaceGeneration}`
          : `recover:${action}:g${detail.workspaceGeneration}:v${detail.version}`,
      version: detail.version,
    });
  return {
    waiting: agentHasTurn,
    interrupted,
    baseRef: detail.baseRef,
    keepEdits: driftDetected ? offerTo("capture_drift") : null,
    resume: interrupted ? offerTo("clear_interruption") : null,
    startOver: offerTo("reset_to_base"),
  };
}

function checksToRun(detail: Detail, offer: MakeOffer) {
  const { activeCandidate: candidate, workspaceGeneration } = detail;
  const plan = detail.plans.find(
    (saved) =>
      saved.version === detail.activePlanVersion &&
      saved.workspaceGeneration === workspaceGeneration &&
      saved.status === "approved",
  );
  if (!plan?.namedChecks.length || !candidate) return null;
  const offerTo = (checkName: string) =>
    offer({
      kind: "check",
      taskId: detail.id,
      candidateId: candidate.id,
      planVersion: plan.version,
      workspaceGeneration,
      missingGrants: missingGrants(detail, plan).grants.filter(
        ({ operation }) => operation === "workspace.check",
      ),
      checkName,
    });
  const names = [...new Set(plan.namedChecks)];
  const ran = names.filter((name) => {
    const last = lastCheck(detail, candidate.id, name);
    return last !== undefined && last.status !== "interrupted";
  });
  return {
    pending: names.filter((name) => !ran.includes(name)).map(offerTo),
    again: ran.map(offerTo),
  };
}

function acceptance(detail: Detail, offer: MakeOffer) {
  const candidate = detail.activeCandidate;
  if (!candidate?.changedFiles.length || !candidate.acceptedRef) return null;
  const branch = branchName(candidate.acceptedRef);
  const undo = (state: AcceptedBranch["state"]) =>
    offer({
      kind: "undo",
      taskId: detail.id,
      candidateId: candidate.id,
      acceptedAt: candidate.acceptedAt,
      branch,
      state,
    });
  // An undo that was cut off can leave the branch of a change that is no longer accepted.
  if (candidate.acceptedAt === null) return undo("leftover");
  const state = candidate.acceptedRefState;
  return undo(state === "moved" || state === "gone" ? state : "present");
}

export function taskActions(detail: Detail, run: TaskRun | null) {
  const offer = <Target extends TaskTarget>(target: Target): Offer<Target> => ({
    ...target,
    seen: JSON.stringify([detail.id, target.kind, ...stateSeen(detail, target)]),
  });
  const turn = TURN_BY_PHASE[detail.phase];
  const needsRecovery = recovering(detail);
  const settled = (turn === "you" || turn === "closed") && !needsRecovery;
  return {
    stop:
      turn === "agent" && detail.phase !== "checking"
        ? offer({
            kind: "stop",
            taskId: detail.id,
            runId: run && run.status !== "failed" ? run.id : null,
          })
        : null,
    retry:
      turn && run?.status === "failed" && run.trigger === "user" && run.retryable
        ? {
            request: offer({ kind: "retry", taskId: detail.id, runId: run.id }),
            error: run.error,
          }
        : null,
    recover: turn && needsRecovery ? recovery(detail, turn === "agent", offer) : null,
    checks: settled ? checksToRun(detail, offer) : null,
    undo: settled && detail.phase !== "asking" ? acceptance(detail, offer) : null,
  };
}
export type TaskActions = ReturnType<typeof taskActions>;

export function stillOffered(
  { stop, retry, recover, checks, undo }: TaskActions,
  { seen }: TaskOffer,
) {
  return [
    stop,
    retry?.request,
    recover?.keepEdits,
    recover?.resume,
    recover?.startOver,
    ...(checks?.pending ?? []),
    ...(checks?.again ?? []),
    undo,
  ].some((offer) => offer?.seen === seen);
}

export type Confirmation = { request: TaskOffer; read: Detail };

export function withdrawal(
  actions: TaskActions,
  detail: Detail,
  { request, read }: Confirmation,
): "changed" | "unknown" | null {
  if (!stillOffered(actions, request)) return "changed";
  // Rakazo sends no digest for a patch over its size limit or for files it can't read.
  const filesUnknown =
    request.kind === "recover" && detail.reconciliation.currentTreeDigest == null;
  return filesUnknown && read !== detail ? "unknown" : null;
}

/** Rakazo replays the saved result of a key it has seen, so `key` is repeated only for a lost request. */
export async function runTaskAction(
  client: Router,
  spaceId: string,
  request: TaskOffer,
  key: string,
  signal: AbortSignal,
) {
  const options = { signal, context: { spaceId } };
  const { taskId } = request;
  const api = client.devWorkspace;
  let undone: unknown;
  try {
    switch (request.kind) {
      case "stop":
        await client.threads.stop(
          {
            devTaskId: taskId,
            ...(request.runId === null ? {} : { expectedRunId: request.runId }),
          },
          options,
        );
        return { kind: "done" } as const;
      case "retry":
        await client.threads.retry({ devTaskId: taskId, runId: request.runId }, options);
        return { kind: "done" } as const;
      case "recover": {
        const { action, operationKey, version } = request;
        await api.workspace.recover(
          { taskId, action, operationKey, expectedVersion: version },
          options,
        );
        return { kind: "done" } as const;
      }
      case "check": {
        const { candidateId, planVersion, workspaceGeneration, checkName } = request;
        for (const grant of request.missingGrants)
          await api.plans.approve({ taskId, planVersion, workspaceGeneration, ...grant }, options);
        await api.checks.run(
          { taskId, candidateId, checkName, operationKey: `check:${key}` },
          options,
        );
        return { kind: "done" } as const;
      }
      case "undo": {
        const { candidateId, acceptedAt } = request;
        undone = await api.candidates.undoAccept(
          { taskId, candidateId, operationKey: `undo:${key}`, expectedAcceptedAt: acceptedAt },
          options,
        );
      }
    }
  } catch (error) {
    return refusal(error);
  }
  // Rakazo saves an undo's key before it looks at the branch, so a repeat may only return the task.
  const { activeCandidate } = decodeDetail(undone);
  return activeCandidate?.id === request.candidateId && activeCandidate.acceptedRef !== null
    ? ({ kind: "unchanged" } as const)
    : ({ kind: "done" } as const);
}
export type TaskActionOutcome = Awaited<ReturnType<typeof runTaskAction>>;
