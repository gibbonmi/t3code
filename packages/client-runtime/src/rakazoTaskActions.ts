import {
  decodeDetail,
  missingGrants,
  recovering,
  refusal,
  type Detail,
  type RecoveryAction,
  type Router,
  type TaskRun,
} from "./rakazo.ts";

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

type Grants = ReturnType<typeof missingGrants>["grants"];
type CandidateTarget = { taskId: string; candidateId: string };
type AcceptedBranch = {
  branch: string;
  state: "present" | "moved" | "gone" | "leftover";
};
type StopTarget = { kind: "stop"; taskId: string };
type RetryTarget = { kind: "retry"; taskId: string; runId: string };
type RecoverTarget = {
  kind: "recover";
  taskId: string;
  action: RecoveryAction;
  operationKey: string;
};
type ChecksTarget = CandidateTarget & {
  kind: "checks";
  planVersion: number;
  workspaceGeneration: number;
  missingGrants: Grants;
  checkNames: ReadonlyArray<string>;
};
type UndoTarget = CandidateTarget & AcceptedBranch & { kind: "undo" };
type TaskTarget = StopTarget | RetryTarget | RecoverTarget | ChecksTarget | UndoTarget;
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
function stateSeen(detail: Detail, run: TaskRun | null, target: TaskTarget) {
  switch (target.kind) {
    case "stop":
      return [run?.id];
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
    case "checks":
      return [
        target.candidateId,
        target.planVersion,
        target.workspaceGeneration,
        target.checkNames.map((name) => [
          name,
          lastCheck(detail, target.candidateId, name)?.createdAt,
        ]),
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
  const offerTo = (checkNames: ReadonlyArray<string>) =>
    offer({
      kind: "checks",
      taskId: detail.id,
      candidateId: candidate.id,
      planVersion: plan.version,
      workspaceGeneration,
      missingGrants: missingGrants(detail, plan).grants.filter(
        ({ operation }) => operation === "workspace.check",
      ),
      checkNames,
    });
  const ran = plan.namedChecks.filter((name) => {
    const last = lastCheck(detail, candidate.id, name);
    return last !== undefined && last.status !== "interrupted";
  });
  const pending = plan.namedChecks.filter((name) => !ran.includes(name));
  return {
    pending: pending.length > 0 ? offerTo(pending) : null,
    again: ran.map((checkName) => ({ checkName, request: offerTo([checkName]) })),
  };
}

function acceptance(detail: Detail, offer: MakeOffer) {
  const candidate = detail.activeCandidate;
  if (!candidate?.changedFiles.length || !candidate.acceptedRef) return null;
  const branch = candidate.acceptedRef.replace(/^refs\/heads\//, "");
  const undo = (state: AcceptedBranch["state"]) =>
    offer({ kind: "undo", taskId: detail.id, candidateId: candidate.id, branch, state });
  // An undo that was cut off can leave the branch of a change that is no longer accepted.
  if (candidate.acceptedAt === null) return undo("leftover");
  const state = candidate.acceptedRefState;
  return undo(state === "moved" || state === "gone" ? state : "present");
}

export function taskActions(detail: Detail, run: TaskRun | null) {
  const offer = <Target extends TaskTarget>(target: Target): Offer<Target> => ({
    ...target,
    seen: JSON.stringify([detail.id, target.kind, ...stateSeen(detail, run, target)]),
  });
  const turn = TURN_BY_PHASE[detail.phase];
  const needsRecovery = recovering(detail);
  const settled = (turn === "you" || turn === "closed") && !needsRecovery;
  return {
    stop:
      turn === "agent" && detail.phase !== "checking"
        ? offer({ kind: "stop", taskId: detail.id })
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
    checks?.pending,
    ...(checks?.again.map(({ request }) => request) ?? []),
    undo,
  ].some((offer) => offer?.seen === seen);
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
        await client.threads.stop({ devTaskId: taskId }, options);
        return { kind: "done" } as const;
      case "retry":
        await client.threads.retry({ devTaskId: taskId, runId: request.runId }, options);
        return { kind: "done" } as const;
      case "recover": {
        const { action, operationKey } = request;
        await api.workspace.recover({ taskId, action, operationKey }, options);
        return { kind: "done" } as const;
      }
      case "checks": {
        const { candidateId, planVersion, workspaceGeneration } = request;
        for (const grant of request.missingGrants)
          await api.plans.approve({ taskId, planVersion, workspaceGeneration, ...grant }, options);
        for (const checkName of request.checkNames)
          await api.checks.run(
            { taskId, candidateId, checkName, operationKey: `check:${key}:${checkName}` },
            options,
          );
        return { kind: "done" } as const;
      }
      case "undo": {
        const { candidateId } = request;
        undone = await api.candidates.undoAccept(
          { taskId, candidateId, operationKey: `undo:${key}` },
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
