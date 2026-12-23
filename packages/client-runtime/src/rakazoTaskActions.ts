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

/** Whose turn each phase is, as Rakazo has it. A phase this page doesn't know offers nothing. */
const TURN: Readonly<Record<string, "agent" | "you" | "closed">> = {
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
type TaskTarget = { taskId: string };
type CandidateTarget = TaskTarget & { candidateId: string };
type StopRequest = TaskTarget & { kind: "stop" };
type RetryRequest = TaskTarget & { kind: "retry"; runId: string };
export type RecoverRequest = TaskTarget & {
  kind: "recover";
  action: RecoveryAction;
  operationKey: string;
};
type CheckRun = { checkName: string; operationKey: string };
type ChecksRequest = CandidateTarget & {
  kind: "checks";
  planVersion: number;
  workspaceGeneration: number;
  /** The plan's approval to run checks, when an earlier approval didn't finish. */
  grants: Grants;
  runs: ReadonlyArray<CheckRun>;
};
export type UndoRequest = CandidateTarget & { kind: "undo"; operationKey: string };
/**
 * Every key but undo's names the state it acts on. A repeat of an unanswered request replays it,
 * and the same press on a newer state is a new request.
 */
export type TaskRequest = StopRequest | RetryRequest | RecoverRequest | ChecksRequest | UndoRequest;

function recovery(detail: Detail, agentHasTurn: boolean) {
  const { driftDetected, interrupted } = detail.reconciliation;
  const requestFor = (action: RecoveryAction): RecoverRequest => ({
    kind: "recover",
    taskId: detail.id,
    action,
    operationKey:
      action === "reset_to_base"
        ? `recover:${action}:g${detail.workspaceGeneration}`
        : `recover:${action}:g${detail.workspaceGeneration}:v${detail.version}`,
  });
  return {
    waiting: agentHasTurn,
    interrupted,
    baseRef: detail.baseRef,
    keepEdits: driftDetected ? requestFor("capture_drift") : null,
    resume: interrupted ? requestFor("clear_interruption") : null,
    startOver: requestFor("reset_to_base"),
  };
}

function checksToRun(detail: Detail) {
  const { activeCandidate: candidate, workspaceGeneration } = detail;
  const plan = detail.plans.find(
    (saved) =>
      saved.version === detail.activePlanVersion &&
      saved.workspaceGeneration === workspaceGeneration &&
      saved.status === "approved",
  );
  if (!plan?.namedChecks.length || !candidate) return null;
  const lines = plan.namedChecks.map((checkName) => {
    const [last] = detail.checks
      .filter((check) => check.checkName === checkName && check.candidateId === candidate.id)
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
    return {
      checkName,
      ran: last !== undefined && last.status !== "interrupted",
      operationKey: `check:${candidate.id}:${checkName}:${last?.createdAt ?? "first"}`,
    };
  });
  const requestFor = (runs: ReadonlyArray<CheckRun>): ChecksRequest => ({
    kind: "checks",
    taskId: detail.id,
    candidateId: candidate.id,
    planVersion: plan.version,
    workspaceGeneration,
    grants: missingGrants(detail, plan).grants.filter(
      ({ operation }) => operation === "workspace.check",
    ),
    runs: runs.map(({ checkName, operationKey }) => ({ checkName, operationKey })),
  });
  const waiting = lines.filter((line) => !line.ran);
  return {
    pending: waiting.length > 0 ? requestFor(waiting) : null,
    again: lines
      .filter((line) => line.ran)
      .map((line) => ({ checkName: line.checkName, request: requestFor([line]) })),
  };
}

type AcceptedBranch = CandidateTarget & {
  branch: string;
  state: "present" | "moved" | "gone" | "leftover";
};

function acceptance(detail: Detail): AcceptedBranch | null {
  const candidate = detail.activeCandidate;
  if (!candidate?.changedFiles.length || !candidate.acceptedRef) return null;
  const branch = candidate.acceptedRef.replace(/^refs\/heads\//, "");
  const target: CandidateTarget = { taskId: detail.id, candidateId: candidate.id };
  // An undo that was cut off can leave the branch of a change that is no longer accepted.
  if (candidate.acceptedAt === null) return { ...target, branch, state: "leftover" };
  const state = candidate.acceptedRefState;
  return { ...target, branch, state: state === "moved" || state === "gone" ? state : "present" };
}

/** Which of Stop, Retry, Recover, Run checks and Undo Rakazo offers for a task as last read. */
export function taskActions(detail: Detail, run: TaskRun | null) {
  const turn = TURN[detail.phase];
  const needsRecovery = recovering(detail);
  const settled = (turn === "you" || turn === "closed") && !needsRecovery;
  const stop: StopRequest | null =
    turn === "agent" && detail.phase !== "checking" ? { kind: "stop", taskId: detail.id } : null;
  const retry: { request: RetryRequest; error: string | null } | null =
    turn && run?.status === "failed" && run.trigger === "user" && run.retryable
      ? { request: { kind: "retry", taskId: detail.id, runId: run.id }, error: run.error }
      : null;
  return {
    stop,
    retry,
    recover: turn && needsRecovery ? recovery(detail, turn === "agent") : null,
    checks: settled ? checksToRun(detail) : null,
    undo: settled && detail.phase !== "asking" ? acceptance(detail) : null,
  };
}
export type TaskActions = ReturnType<typeof taskActions>;

/** Whether an unanswered request still has something to repeat, or a read shows that it landed. */
export function stillOffered(actions: TaskActions, request: TaskRequest) {
  switch (request.kind) {
    case "stop":
      return actions.stop !== null;
    case "retry":
      return actions.retry?.request.runId === request.runId;
    case "recover": {
      const { keepEdits, resume, startOver } = actions.recover ?? {};
      return [keepEdits, resume, startOver].some(
        (offer) => offer?.operationKey === request.operationKey,
      );
    }
    case "checks": {
      const { pending, again = [] } = actions.checks ?? {};
      const offered = [pending, ...again.map((check) => check.request)].flatMap(
        (offer) => offer?.runs ?? [],
      );
      return request.runs.some((run) =>
        offered.some(({ operationKey }) => operationKey === run.operationKey),
      );
    }
    case "undo":
      return actions.undo?.candidateId === request.candidateId;
  }
}

/** Sends one action. It throws when Rakazo didn't answer, so the same request can be repeated. */
export async function runTaskAction(
  client: Router,
  spaceId: string,
  request: TaskRequest,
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
        for (const grant of request.grants)
          await api.plans.approve({ taskId, planVersion, workspaceGeneration, ...grant }, options);
        for (const run of request.runs)
          await api.checks.run({ taskId, candidateId, ...run }, options);
        return { kind: "done" } as const;
      }
      case "undo": {
        const { candidateId, operationKey } = request;
        undone = await api.candidates.undoAccept({ taskId, candidateId, operationKey }, options);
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
