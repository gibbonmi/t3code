import { type Client, createORPCClient, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { Schema } from "effect";

import {
  chatState,
  type FormValues,
  goAhead,
  newestPrompt,
  olderPage,
  type Question,
  taskChat,
  type TaskChat,
} from "./rakazoChat.ts";

const decodeRoster = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      status: Schema.String,
      runErrorId: Schema.NullOr(Schema.String),
      modelProvider: Schema.optional(Schema.NullOr(Schema.String)),
      modelId: Schema.optional(Schema.NullOr(Schema.String)),
      thinkingLevel: Schema.optional(Schema.NullOr(Schema.String)),
      archivedAt: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
);

export function workspaceBots(raw: unknown) {
  return decodeRoster(raw).map(({ id, name, status, runErrorId, ...bot }) => {
    function state() {
      switch (status) {
        case "waiting_input":
        case "waiting_takeover":
          return "asking";
        case "running":
        case "leased":
          return "working";
        case "queued":
          return "queued";
        case "idle":
          return runErrorId ? "failed" : "idle";
        default:
          return "unknown";
      }
    }
    return {
      id,
      name,
      state: state(),
      archived: Boolean(bot.archivedAt),
      model:
        bot.modelProvider && bot.modelId
          ? {
              provider: bot.modelProvider,
              modelId: bot.modelId,
              thinkingLevel: bot.thinkingLevel ?? null,
            }
          : null,
    };
  });
}

const Project = Schema.Struct({
  id: Schema.String,
  spaceId: Schema.String,
  name: Schema.String,
  repositoryKey: Schema.String,
  defaultBaseRef: Schema.String,
  defaultBaseCommit: Schema.String,
  archivedAt: Schema.NullOr(Schema.String),
});
const Task = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  title: Schema.String,
  bot: Schema.Struct({ id: Schema.String, name: Schema.String }),
  phase: Schema.String,
  hasAnswer: Schema.Boolean,
  workspaceGeneration: Schema.Number,
  activeCandidateId: Schema.NullOr(Schema.String),
  activePlanVersion: Schema.Number,
});
const ModelNames = Schema.Struct({
  provider: Schema.NullOr(Schema.String),
  modelId: Schema.NullOr(Schema.String),
});
const ModelReport = Schema.Struct({
  ...ModelNames.fields,
  unconfirmed: Schema.optional(ModelNames),
});
const Detail = Schema.Struct({
  ...Task.fields,
  spaceId: Schema.String,
  threadId: Schema.String,
  baseRef: Schema.String,
  interruptionReason: Schema.NullOr(Schema.String),
  version: Schema.Number,
  modelProvider: Schema.NullOr(Schema.String),
  modelId: Schema.NullOr(Schema.String),
  thinkingLevel: Schema.NullOr(Schema.String),
  effectiveModel: ModelReport,
  planApprovableWhileAsking: Schema.optional(Schema.Boolean),
  reconciliation: Schema.Struct({
    driftDetected: Schema.Boolean,
    interrupted: Schema.Boolean,
    currentTreeDigest: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  grants: Schema.Array(
    Schema.Struct({
      planVersion: Schema.Number,
      workspaceGeneration: Schema.Number,
      operation: Schema.String,
      status: Schema.String,
      grantedAt: Schema.String,
    }),
  ),
  plans: Schema.Array(
    Schema.Struct({
      taskId: Schema.String,
      version: Schema.Number,
      workspaceGeneration: Schema.Number,
      status: Schema.String,
      summary: Schema.String,
      planSteps: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          title: Schema.String,
          detail: Schema.optional(Schema.String),
        }),
      ),
      writeScope: Schema.Array(Schema.String),
      namedChecks: Schema.Array(Schema.String),
    }),
  ),
  activeCandidate: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      taskId: Schema.String,
      sequence: Schema.Number,
      planVersion: Schema.optional(Schema.Number),
      workspaceGeneration: Schema.Number,
      patchText: Schema.String,
      changedFiles: Schema.Array(Schema.Struct({ path: Schema.String })),
      acceptedRef: Schema.NullOr(Schema.String),
      acceptedCommit: Schema.NullOr(Schema.String),
      acceptedAt: Schema.NullOr(Schema.String),
      // "gone" when the accepted branch doesn't exist. Absent on an older Rakazo server.
      acceptedRefState: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
  checks: Schema.Array(
    Schema.Struct({
      candidateId: Schema.String,
      taskId: Schema.String,
      workspaceGeneration: Schema.Number,
      checkName: Schema.String,
      commandSummary: Schema.String,
      status: Schema.String,
      output: Schema.String,
      createdAt: Schema.String,
    }),
  ),
});
export const decodeDetail = Schema.decodeUnknownSync(Detail);
const decodeCandidates = Schema.decodeUnknownSync(
  Schema.Struct({ candidates: Schema.optional(Schema.Array(Detail.fields.activeCandidate)) }),
);
const decodeProject = Schema.decodeUnknownSync(Project);
const decodeProjects = Schema.decodeUnknownSync(Schema.Array(Project));
const decodeCapabilities = Schema.decodeUnknownSync(
  Schema.Struct({
    authorizedRepositories: Schema.Array(
      Schema.Struct({
        repositoryKey: Schema.String,
        displayName: Schema.String,
        defaultBaseRef: Schema.String,
      }),
    ),
    // Absent on an older Rakazo server.
    newTaskModels: Schema.optional(
      Schema.Array(Schema.Struct({ ...ModelReport.fields, botId: Schema.String })),
    ),
  }),
);
const decodeTasks = Schema.decodeUnknownSync(Schema.Array(Task));
const ReasoningSettings = Schema.Record(
  Schema.String,
  Schema.Struct({
    reasoning: Schema.optional(Schema.Boolean),
    thinkingLevel: Schema.optional(Schema.String),
  }),
);
// Only what names a connection's models and how they reason. Addresses and key state stay in Rakazo.
const decodeConnections = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      provider: Schema.String,
      label: Schema.String,
      modelId: Schema.optional(Schema.String),
      enabledModelIds: Schema.optional(Schema.Array(Schema.String)),
      apiProtocol: Schema.optional(Schema.String),
      thinkingLevel: Schema.optional(Schema.NullOr(Schema.String)),
      modelSettings: Schema.optional(ReasoningSettings),
      modelDefaults: Schema.optional(ReasoningSettings),
    }),
  ),
);
const Workspace = Schema.Struct({ id: Schema.String, name: Schema.String });
// Rakazo calls a workspace a Space. `current` is the one the request acted in, with its roster.
const decodeNavigation = Schema.decodeUnknownSync(
  Schema.Struct({
    current: Schema.Struct({ ...Workspace.fields, bots: Schema.Unknown }),
    spaces: Schema.Array(
      Schema.Struct({ ...Workspace.fields, paused: Schema.optional(Schema.Boolean) }),
    ),
  }),
);
const decodeComputer = Schema.decodeUnknownSync(
  Schema.Struct({ computerId: Schema.optional(Schema.String), state: Schema.String }),
);
const isAccount = Schema.is(Schema.Struct({ userId: Schema.NonEmptyString }));
const isSignIn = Schema.is(
  Schema.Struct({
    token: Schema.NonEmptyString,
    user: Schema.Struct({ email: Schema.String }),
  }),
);

/** The native session and the account it belongs to, from Rakazo's email sign-in reply. */
export function desktopSession(reply: unknown) {
  return isSignIn(reply) ? { token: reply.token, email: reply.user.email } : null;
}

export type RakazoTask = typeof Task.Type;
export type RakazoProject = typeof Project.Type;
/** An authorized repository with no open project in the workspace. An archived one keeps its saved name and pinned base. */
export type AvailableRepository = {
  repositoryKey: string;
  name: string;
  defaultBaseRef: string;
  archived: { defaultBaseCommit: string; archivedAt: string } | null;
};
/** null only asks which workspace the session opens. */
type WorkspaceContext = { spaceId: string | null };
type Call<Input, Output = unknown> = Client<WorkspaceContext, Input, Output, unknown>;
export type Router = {
  me: Call<undefined>;
  spaces: { list: Call<undefined> };
  devWorkspace: {
    capabilities: Call<undefined>;
    projects: {
      list: Call<{ includeArchived: true }>;
      create: Call<{ repositoryKey: string; name: string; defaultBaseRef: string }>;
    };
    tasks: {
      list: Call<{ projectId: string }>;
      get: Call<{ taskId: string }>;
      create: Call<{
        projectId: string;
        botId: string;
        title: string;
        initialPrompt: string;
        modelProvider?: string;
        modelId?: string;
        thinkingLevel?: string | null;
        clientNonce: string;
      }>;
      update: Call<{
        taskId: string;
        modelProvider: string | null;
        modelId: string | null;
        thinkingLevel: string | null;
      }>;
    };
    plans: {
      approve: Call<{
        taskId: string;
        planVersion: number;
        workspaceGeneration: number;
        operation: PlanOperation;
        operationKey: string;
      }>;
    };
    candidates: {
      accept: Call<{ taskId: string; candidateId: string; operationKey: string }>;
      undoAccept: Call<{
        taskId: string;
        candidateId: string;
        operationKey: string;
        expectedAcceptedAt: string | null;
      }>;
    };
    workspace: {
      recover: Call<{
        taskId: string;
        action: RecoveryAction;
        operationKey: string;
        expectedVersion: number;
      }>;
    };
    checks: {
      run: Call<{ taskId: string; candidateId: string; checkName: string; operationKey: string }>;
    };
  };
  threads: {
    get: Call<{ devTaskId: string }>;
    messages: Call<{ devTaskId: string; before: number }>;
    send: Call<{ devTaskId: string; expectedThreadId: string; text: string; clientNonce: string }>;
    stop: Call<{ devTaskId: string; expectedRunId?: string }>;
    retry: Call<{ devTaskId: string; runId: string }>;
    answer: Call<{
      devTaskId: string;
      expectedThreadId: string;
      runId: string;
      messageId: string;
      answer: string;
    }>;
    answerToolQuestion: Call<{
      devTaskId: string;
      messageId: string;
      action: "accept" | "decline";
      values?: FormValues;
    }>;
  };
  models: { credentials: Call<undefined> };
  computer: { status: Call<{ botId: string }> };
  notifications: { subscribe: Call<undefined, AsyncIterable<{ type: string }>> };
};
type PlanOperation = "workspace.write" | "workspace.check";
export type RecoveryAction = "capture_drift" | "clear_interruption" | "reset_to_base";

function checkedOrigin(origin: string) {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  ) {
    throw new Error("Expected a Rakazo HTTPS or loopback origin");
  }
  return url;
}

/** With a `userId`, Rakazo refuses every call once the browser's cookies belong to someone else. */
export function rakazoClient(
  origin: string,
  requestFromBrowser: typeof fetch,
  apiOrigin?: string,
  desktop?: { url: string; token: string },
  userId?: string,
) {
  const web = checkedOrigin(origin);
  const url = apiOrigin ? checkedOrigin(apiOrigin) : web;
  if (desktop) {
    const relay = new URL(desktop.url);
    if (
      relay.protocol !== "http:" ||
      relay.hostname !== "127.0.0.1" ||
      desktop.url !== relay.origin + "/__rakazo"
    )
      throw new Error("Expected the local desktop relay");
  }
  return createORPCClient<Router>(
    new RPCLink<WorkspaceContext>({
      url: desktop ? desktop.url + "/rpc" : new URL("/rpc", url),
      headers: ({ context }) => ({
        ...(desktop ? { Authorization: `Bearer ${desktop.token}` } : {}),
        ...(context.spaceId === null ? {} : { "x-rakazo-space-id": context.spaceId }),
        ...(userId === undefined ? {} : { "x-rakazo-expected-user-id": userId }),
      }),
      fetch: (request, init, options) =>
        requestFromBrowser(request, {
          ...init,
          credentials: desktop ? "omit" : "include",
          cache: "no-store",
          redirect: "error",
          signal: options.signal ?? null,
        }),
    }),
  );
}

export function taskGroup(status: string) {
  switch (status) {
    case "new":
    case "answered":
      return "tasks";
    case "working":
    case "planning":
    case "checking":
    case "starting":
      return "active";
    case "accepted":
    case "branch_removed":
    case "archived":
      return "closed";
    default:
      return "attention";
  }
}

export type Detail = typeof Detail.Type;
type Plan = Detail["plans"][number];

const ACCEPTABLE_PHASES = new Set([
  "stopped",
  "changed",
  "check_failed",
  "check_interrupted",
  "verified",
  "failed",
]);

export function branchName(ref: string) {
  return ref.replace(/^refs\/heads\//, "");
}

export function recovering(detail: Detail) {
  return detail.reconciliation.driftDetected || detail.reconciliation.interrupted;
}

/**
 * The grants a plan still lacks. Every key comes from the plan, so a repeat replays. Rakazo's own
 * client makes the same grant keys.
 */
export function missingGrants(detail: Detail, plan: Plan) {
  const grantsOf = (operation: PlanOperation, status: string) =>
    detail.grants.filter(
      (grant) =>
        grant.planVersion === plan.version &&
        grant.workspaceGeneration === plan.workspaceGeneration &&
        grant.operation === operation &&
        grant.status === status,
    ).length;
  const keyOf = (operation: PlanOperation) => {
    const key = `approve:v${plan.version}:g${plan.workspaceGeneration}:${operation === "workspace.check" ? "check" : "write"}`;
    const invalidated = grantsOf(operation, "invalidated");
    return invalidated ? `${key}:${invalidated}` : key;
  };
  const operations: PlanOperation[] = plan.namedChecks.length
    ? ["workspace.write", "workspace.check"]
    : ["workspace.write"];
  return {
    grants: operations
      .filter((operation) => !grantsOf(operation, "granted") && !grantsOf(operation, "consumed"))
      .map((operation) => ({ operation, operationKey: keyOf(operation) })),
    writeKey: keyOf("workspace.write"),
  };
}

/** Rakazo lets the bot write only while an approved plan still has its write grant. */
function isApproved(detail: Detail, plan: Plan) {
  return (
    plan.status === "approved" &&
    !missingGrants(detail, plan).grants.some(({ operation }) => operation === "workspace.write")
  );
}

function planApproval(detail: Detail, plan: Plan) {
  const besideQuestion = detail.phase === "asking" && detail.planApprovableWhileAsking === true;
  if (
    (detail.phase !== "plan_ready" && !besideQuestion) ||
    isApproved(detail, plan) ||
    recovering(detail)
  )
    return null;
  const { grants, writeKey } = missingGrants(detail, plan);
  return {
    taskId: detail.id,
    threadId: detail.threadId,
    planVersion: plan.version,
    workspaceGeneration: plan.workspaceGeneration,
    grants,
    continueNonce: `continue:${writeKey}`,
    besideQuestion,
  };
}
export type PlanApproval = NonNullable<ReturnType<typeof planApproval>> & {
  promptSeq: number | null;
};

/**
 * What Rakazo says a turn will run. "none" can't start. "unconfirmed" is Rakazo not finding out in
 * time, and then it may not even name the model that is due.
 */
export type ReportedModel =
  | { kind: "runs"; model: ModelRef }
  | { kind: "unconfirmed"; model: ModelRef | null }
  | { kind: "none" };

function namedModel({ provider, modelId }: typeof ModelNames.Type): ModelRef | null {
  return provider && modelId ? { provider, modelId } : null;
}

function reportedModel(report: typeof ModelReport.Type): ReportedModel {
  const model = namedModel(report);
  if (model) return { kind: "runs", model };
  if (report.unconfirmed) return { kind: "unconfirmed", model: namedModel(report.unconfirmed) };
  return { kind: "none" };
}

/** What the task's next turn runs on, and the task's own choice; without one it follows its bot. */
function nextTurnModel(detail: Detail) {
  const { effectiveModel, modelProvider, modelId, thinkingLevel } = detail;
  return {
    version: detail.version,
    runs: reportedModel(effectiveModel),
    own: modelProvider && modelId ? { provider: modelProvider, modelId, thinkingLevel } : null,
  };
}
export type NextTurn = ReturnType<typeof nextTurnModel>;

export function currentEvidence(row: RakazoTask, raw: unknown) {
  const detail = decodeDetail(raw);
  const candidate = detail.activeCandidate;
  if (
    detail.id !== row.id ||
    detail.projectId !== row.projectId ||
    detail.phase !== row.phase ||
    detail.activePlanVersion !== row.activePlanVersion ||
    detail.activeCandidateId !== row.activeCandidateId ||
    detail.workspaceGeneration !== row.workspaceGeneration ||
    (candidate?.id ?? null) !== row.activeCandidateId ||
    (candidate &&
      (candidate.taskId !== row.id || candidate.workspaceGeneration !== row.workspaceGeneration))
  ) {
    return { kind: "changed" } as const;
  }
  const { interruptionReason, hasAnswer } = detail;
  const nextTurn = nextTurnModel(detail);
  const plan = detail.plans.find(
    (plan) =>
      plan.taskId === row.id &&
      plan.workspaceGeneration === row.workspaceGeneration &&
      plan.version === row.activePlanVersion &&
      (plan.status === "draft" || plan.status === "approved"),
  );
  if (!candidate) {
    if (plan)
      return {
        kind: "plan",
        plan,
        planApproved: isApproved(detail, plan),
        planIsNew: true,
        approval: planApproval(detail, plan),
        interruptionReason,
        hasAnswer,
        threadId: detail.threadId,
        nextTurn,
        detail,
      } as const;
    return {
      kind: "empty",
      interruptionReason,
      hasAnswer,
      threadId: detail.threadId,
      nextTurn,
      detail,
    } as const;
  }
  const checks = new Map<string, (typeof detail.checks)[number]>();
  for (const check of detail.checks) {
    if (
      check.taskId !== row.id ||
      check.candidateId !== candidate.id ||
      check.workspaceGeneration !== candidate.workspaceGeneration
    )
      continue;
    const previous = checks.get(check.checkName);
    if (!previous || Date.parse(check.createdAt) > Date.parse(previous.createdAt))
      checks.set(check.checkName, check);
  }
  const { acceptedRef, acceptedCommit, acceptedAt, acceptedRefState } = candidate;
  const planApproved = plan !== undefined && isApproved(detail, plan);
  const planIsNew =
    plan !== undefined &&
    candidate.planVersion !== undefined &&
    candidate.planVersion < plan.version;
  return {
    kind: "current",
    plan: plan ?? null,
    planApproved,
    planIsNew,
    approval: plan ? planApproval(detail, plan) : null,
    threadId: detail.threadId,
    sequence: candidate.sequence,
    patch: candidate.patchText,
    checks: [...checks.values()],
    interruptionReason,
    hasAnswer,
    nextTurn,
    detail,
    accept:
      acceptedAt === null &&
      candidate.changedFiles.length > 0 &&
      ACCEPTABLE_PHASES.has(detail.phase) &&
      !(planApproved && planIsNew) &&
      !recovering(detail)
        ? { taskId: detail.id, candidateId: candidate.id }
        : null,
    accepted:
      acceptedAt !== null && acceptedRef !== null
        ? {
            branch: branchName(acceptedRef),
            commit: acceptedCommit,
            branchGone: acceptedRefState === "gone",
          }
        : null,
  } as const;
}

function withChat(evidence: ReturnType<typeof currentEvidence>, chat: TaskChat | null) {
  if (evidence.kind !== "plan" && evidence.kind !== "current") return evidence;
  const openRuns = chat?.activeRuns?.length;
  const promptSeq = chat && openRuns === 0 ? newestPrompt(chat) : null;
  const approval: PlanApproval | null = evidence.approval && { ...evidence.approval, promptSeq };
  return { ...evidence, approval, promptSeq, runIsOpen: Boolean(openRuns) };
}
export type PlannedEvidence = Extract<ReturnType<typeof withChat>, { runIsOpen: boolean }>;

// Rakazo keeps a task it only answered "new", so no other phase can read as answered.
function taskStatus(
  row: RakazoTask,
  evidence: ReturnType<typeof currentEvidence> | null,
  state: ReturnType<typeof chatState>,
) {
  // The list says accepted either way. Only the open task says whether its branch still exists.
  if (row.phase === "accepted" && evidence?.kind === "current" && evidence.accepted?.branchGone)
    return "branch_removed";
  if (row.phase !== "new" || evidence?.kind === "changed") return row.phase;
  if (state) return state;
  return (evidence ?? row).hasAnswer ? "answered" : "new";
}

export type RakazoSelection = {
  spaceId?: string;
  projectId?: string;
  taskId?: string;
};
export type ReadRequest = {
  selection: RakazoSelection;
  skipTask?: boolean;
};

// Projects is an optional lab. A viewer can still have access to the bot roster.
function projectsRefused(error: unknown): null {
  if (error instanceof ORPCError && error.status === 403) return null;
  throw error;
}

// oxlint-disable-next-line effecttsgo/extends-native-error -- this reader is plain promises; TaskDropped is a local sentinel.
class TaskDropped extends Error {}

function taskUnavailable(error: unknown): null {
  if (!(error instanceof ORPCError))
    throw new TaskDropped("Rakazo's reply about a task was lost", { cause: error });
  if (error.status >= 500) return null;
  throw error;
}

function readCapabilities(client: Router, spaceId: string, signal: AbortSignal) {
  return client.devWorkspace
    .capabilities(undefined, { signal, context: { spaceId } })
    .then(decodeCapabilities, projectsRefused);
}

type KnownCapabilities = {
  read: Awaited<ReturnType<typeof readCapabilities>>;
  /** Rakazo may have changed a new task's model since. */
  outdated: boolean;
};

/**
 * Rakazo inspects every checkout to list repositories, which can take seconds, so a task's reads
 * use the last listing.
 */
const lastCapabilities = new WeakMap<Router, Map<string, KnownCapabilities>>();

function capabilitiesReadBy(client: Router) {
  const read = lastCapabilities.get(client) ?? new Map<string, KnownCapabilities>();
  lastCapabilities.set(client, read);
  return read;
}

function readModelConnections(client: Router, spaceId: string, signal: AbortSignal) {
  return client.models
    .credentials(undefined, { signal, context: { spaceId } })
    .then(decodeConnections, projectsRefused);
}

type BotName = { id: string; name: string };
export type BrokenComputer = { id: string; bots: [BotName, ...BotName[]] };
export type BrokenComputers = { spaceId: string; computers: ReadonlyArray<BrokenComputer> };

// Browsers open six connections to a server at most, and the project's own reads need the rest.
const COMPUTER_READS = 2;
const COMPUTER_READ_TIMEOUT_MS = 10_000;

async function readBrokenComputers(
  client: Router,
  spaceId: string,
  bots: ReturnType<typeof workspaceBots>,
  lastRead: Map<string, ReturnType<typeof decodeComputer>>,
  signal: AbortSignal,
) {
  const active = bots.filter((bot) => !bot.archived);
  const queue = active.values();
  async function readRest() {
    for (const bot of queue) {
      if (signal.aborted) return;
      await client.computer
        .status(
          { botId: bot.id },
          {
            signal: AbortSignal.any([signal, AbortSignal.timeout(COMPUTER_READ_TIMEOUT_MS)]),
            context: { spaceId },
          },
        )
        .then((status) => lastRead.set(bot.id, decodeComputer(status)))
        // A failed read says nothing about the computer, so its last status stands.
        .catch(() => {});
    }
  }
  await Promise.all(Array.from({ length: COMPUTER_READS }, readRest));
  const broken = new Map<string, BrokenComputer>();
  for (const { id, name } of active) {
    const status = lastRead.get(id);
    if (status?.state !== "error") continue;
    const computerId = status.computerId ?? id;
    const shared = broken.get(computerId);
    if (shared) shared.bots.push({ id, name });
    else broken.set(computerId, { id: computerId, bots: [{ id, name }] });
  }
  return [...broken.values()];
}

type ProjectList = Awaited<ReturnType<typeof readList>>;
export type WorkspaceBot = ProjectList["bots"][number];
type ProjectRead = ReturnType<typeof withTask>;
type TaskRead = {
  evidence: ReturnType<typeof withChat> | null;
  chat: TaskChat | null;
  requestedId: string | undefined;
};
const unread: TaskRead = { evidence: null, chat: null, requestedId: undefined };

async function readList(
  client: Router,
  selection: RakazoSelection & { spaceId: string },
  signal: AbortSignal,
  capabilitiesRead = readCapabilities(client, selection.spaceId, signal),
  connections = readModelConnections(client, selection.spaceId, signal),
) {
  const options = { signal, context: { spaceId: selection.spaceId } };
  const api = client.devWorkspace;
  const [navigation, savedProjects, capabilities, modelConnections] = await Promise.all([
    client.spaces.list(undefined, options).then(decodeNavigation),
    api.projects
      .list({ includeArchived: true }, options)
      .then(decodeProjects)
      .catch(projectsRefused),
    capabilitiesRead,
    connections,
  ]);
  if (navigation.current.id !== selection.spaceId)
    throw new Error("Rakazo answered for another workspace");
  const projects = savedProjects?.filter((p) => p.archivedAt === null) ?? [];
  const availableRepositories = savedProjects
    ? (capabilities?.authorizedRepositories ?? []).flatMap((repository): AvailableRepository[] => {
        const saved = savedProjects.find((p) => p.repositoryKey === repository.repositoryKey);
        if (!saved)
          return [
            {
              repositoryKey: repository.repositoryKey,
              name: repository.displayName,
              defaultBaseRef: repository.defaultBaseRef,
              archived: null,
            },
          ];
        if (saved.archivedAt === null) return [];
        return [
          {
            repositoryKey: saved.repositoryKey,
            name: saved.name,
            defaultBaseRef: saved.defaultBaseRef,
            archived: {
              defaultBaseCommit: saved.defaultBaseCommit,
              archivedAt: saved.archivedAt,
            },
          },
        ];
      })
    : [];
  const project =
    selection.projectId === undefined
      ? projects[0]
      : projects.find((p) => p.id === selection.projectId);
  const rows = project
    ? decodeTasks(await api.tasks.list({ projectId: project.id }, options)).filter(
        (t) => t.projectId === project.id,
      )
    : [];
  const tasks = rows.map((row) => ({ ...row, status: taskStatus(row, null, null) }));
  return {
    workspace: { id: navigation.current.id, name: navigation.current.name },
    workspaces: navigation.spaces,
    bots: workspaceBots(navigation.current.bots).map((bot) => {
      const report = capabilities?.newTaskModels?.find(({ botId }) => botId === bot.id);
      return { ...bot, newTaskModel: report ? reportedModel(report) : null };
    }),
    reportsModels: capabilities?.newTaskModels !== undefined,
    newTaskModelsOutdated: false,
    projects,
    projectAccessDenied: savedProjects === null,
    availableRepositories,
    modelConnections,
    project,
    tasks,
    task: tasks.find((t) => t.id === selection.taskId),
  };
}

async function readTask(
  client: Router,
  spaceId: string,
  row: RakazoTask,
  signal: AbortSignal,
  withdraw?: (taskId: string) => void,
): Promise<TaskRead> {
  const options = { signal, context: { spaceId } };
  const [opened, thread] = await Promise.all([
    client.devWorkspace.tasks.get({ taskId: row.id }, options).then(
      (detail) => currentEvidence(row, detail),
      (error: unknown) => {
        const unavailable = taskUnavailable(error);
        if (!signal.aborted) withdraw?.(row.id);
        return unavailable;
      },
    ),
    // The chat only adds to the task, so a failed read leaves the rest in place.
    client.threads.get({ devTaskId: row.id }, options).catch(() => null),
  ]);
  const chat =
    opened && opened.kind !== "changed"
      ? taskChat(
          { spaceId, threadId: opened.threadId, botId: row.bot.id },
          thread,
          opened.detail.grants.filter(({ operation }) => operation === "workspace.write"),
        )
      : null;
  return { evidence: opened && withChat(opened, chat), chat, requestedId: row.id };
}

function withTask(list: ProjectList, { evidence, chat, requestedId }: TaskRead) {
  const task =
    list.task && evidence
      ? { ...list.task, status: taskStatus(list.task, evidence, chatState(chat)) }
      : undefined;
  return {
    ...list,
    tasks: task ? list.tasks.map((row) => (row.id === task.id ? task : row)) : list.tasks,
    task,
    evidence,
    chat,
    requestedId,
    outdated: false,
    wentOn: false,
  };
}

export async function readProject(
  client: Router,
  selection: RakazoSelection & { spaceId: string },
  signal: AbortSignal,
) {
  const list = await readList(client, selection, signal);
  return withTask(
    list,
    list.task
      ? await readTask(client, selection.spaceId, list.task, signal)
      : { ...unread, requestedId: selection.taskId },
  );
}

/**
 * Saves one authorized repository as a project of this workspace and starts nothing.
 * Rakazo keeps one project per repository, so a retry returns the project an unanswered
 * request saved, and an archived project comes back at its original pinned base. Rakazo restores
 * whatever is archived, so one that was archived after `repository` was read is left alone.
 */
export async function importRepository(
  client: Router,
  spaceId: string,
  repository: AvailableRepository,
  signal: AbortSignal,
) {
  const api = client.devWorkspace.projects;
  const options = { signal, context: { spaceId } };
  let reply: unknown;
  try {
    const saved = decodeProjects(await api.list({ includeArchived: true }, options)).find(
      (project) => project.repositoryKey === repository.repositoryKey,
    );
    if (saved?.archivedAt && saved.archivedAt !== repository.archived?.archivedAt)
      return { kind: "changed" } as const;
    reply = await api.create(
      {
        repositoryKey: repository.repositoryKey,
        name: repository.name,
        defaultBaseRef: repository.defaultBaseRef,
      },
      options,
    );
  } catch (error) {
    return refusal(error);
  }
  const project = decodeProject(reply);
  if (
    project.spaceId !== spaceId ||
    project.repositoryKey !== repository.repositoryKey ||
    project.archivedAt !== null
  )
    throw new Error("Rakazo saved a different project");
  return { kind: "saved", project } as const;
}

export const T3_CODE_CONNECTION = "T3 Code";
export const COMPATIBLE_PROVIDER = "openai-compatible";
export type ModelConnections = NonNullable<Awaited<ReturnType<typeof readModelConnections>>>;
type ModelRef = { provider: string; modelId: string };
/** A model with the effort levels it can be asked for, lowest first; none when it has no choice. */
export type ModelChoice = ModelRef & {
  label: string;
  levels: ReadonlyArray<Effort>;
  /** The level it runs at when nobody picks one. */
  defaultLevel: Effort | null;
};
/** A model and effort exactly as a task saves them. */
export type TaskModel = ModelRef & { thinkingLevel: string | null };

/** The effort levels T3's CLIs and Rakazo both name, lowest first. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export function sameModel(left: ModelRef | null, right: ModelRef | null) {
  return left?.provider === right?.provider && left?.modelId === right?.modelId;
}

/** The wanted effort where the model has it, else the model's default, so none outlives its model. */
export function effortFor(choice: ModelChoice, wanted: string | null | undefined) {
  return choice.levels.find((level) => level === wanted) ?? choice.defaultLevel;
}

/** The id T3's companion serves a model under, so two instances of one driver stay apart. */
export function t3ModelId(instanceId: string, slug: string) {
  return instanceId + "/" + slug;
}

/** What T3 runs now, by `t3ModelId`, and every provider instance it has in any state. */
export type LiveT3 = {
  models: ReadonlyArray<{ modelId: string; label: string; levels: ReadonlyArray<Effort> }>;
  instanceIds: ReadonlyArray<string>;
};

type ModelConnection = ModelConnections[number];

function servedModels(connection: ModelConnection) {
  if (connection.enabledModelIds?.length) return connection.enabledModelIds;
  return connection.modelId ? [connection.modelId] : [];
}

/** The efforts both T3's model and Rakazo's connection to it support, and the one Rakazo falls back to. */
function sharedEfforts(
  connection: ModelConnection | undefined,
  modelId: string,
  levels: ReadonlyArray<Effort>,
) {
  const own = connection?.modelSettings?.[modelId];
  const inherited = connection?.modelDefaults?.[modelId];
  if (!connection || !(own?.reasoning ?? inherited?.reasoning))
    return { levels: [], defaultLevel: null };
  // Rakazo turns every Anthropic Messages effort into a budget that stops at high.
  const shared =
    connection.apiProtocol === "anthropic-messages"
      ? levels.filter((level) => level !== "xhigh" && level !== "max")
      : levels;
  const saved =
    own?.thinkingLevel ??
    inherited?.thinkingLevel ??
    (connection.modelId === modelId ? connection.thinkingLevel : null);
  return {
    levels: shared,
    defaultLevel:
      shared.find((level) => level === saved) ??
      shared.find((level) => level === "medium") ??
      shared[0] ??
      null,
  };
}

/**
 * Models T3 runs that Rakazo reaches through the T3 Code connection, by exact id. An id another
 * compatible connection serves is left out: a task names no connection, so it could run there.
 * A bot's own model that T3 would run is offered only here, never as the bot's default.
 */
export function t3CodeModels<BotModel extends ModelRef>(
  connections: ModelConnections | null,
  live: LiveT3,
  botModel: BotModel | null,
) {
  const compatible = (connections ?? []).filter(
    (connection) => connection.provider === COMPATIBLE_PROVIDER,
  );
  const bridge = compatible.filter((connection) => connection.label === T3_CODE_CONNECTION);
  const exposed = new Set(bridge.flatMap(servedModels));
  const elsewhere = new Set(
    compatible
      .filter((connection) => connection.label !== T3_CODE_CONNECTION)
      .flatMap(servedModels),
  );
  const running = new Set(live.models.map((model) => model.modelId));
  const models = live.models.flatMap((model): ModelChoice[] =>
    exposed.has(model.modelId) && !elsewhere.has(model.modelId)
      ? [
          {
            provider: COMPATIBLE_PROVIDER,
            modelId: model.modelId,
            label: model.label,
            ...sharedEfforts(
              bridge.find((connection) => servedModels(connection).includes(model.modelId)),
              model.modelId,
              model.levels,
            ),
          },
        ]
      : [],
  );
  const botChoice = models.find((model) => sameModel(model, botModel));
  const instanceEnd = botModel?.modelId.indexOf("/") ?? -1;
  const botRunsOnT3 =
    botModel?.provider === COMPATIBLE_PROVIDER &&
    (exposed.has(botModel.modelId) ||
      (instanceEnd > 0 && live.instanceIds.includes(botModel.modelId.slice(0, instanceEnd))));
  return {
    connected: bridge.length > 0,
    models,
    botChoice: botChoice ?? null,
    botDefault: botModel && !botChoice && !botRunsOnT3 ? botModel : null,
    notRunning: [...exposed].filter((id) => !running.has(id)).length,
    shared: [...exposed].filter((id) => running.has(id) && elsewhere.has(id)).length,
  };
}

const TITLE_LENGTH = 80;

/** Rakazo's own title rule: the prompt's first line, cut at a word near 80 characters. */
function taskTitle(prompt: string) {
  const [line = ""] = prompt.trim().split("\n");
  const characters = Array.from(line.trim());
  if (characters.length <= TITLE_LENGTH) return characters.join("");
  const cut = characters.slice(0, TITLE_LENGTH + 1).join("");
  const lastSpace = cut.lastIndexOf(" ");
  return lastSpace > 0
    ? cut.slice(0, lastSpace).trimEnd()
    : characters.slice(0, TITLE_LENGTH).join("");
}

/** No write ends the sign-in, since Rakazo also answers 401 for a workspace the person has left. */
export function refusal(error: unknown) {
  if (!(error instanceof ORPCError)) throw error;
  // Rakazo's own client counts these as uncertain delivery, so a retry must keep its key.
  if (error.status === 408 || error.status === 429) throw error;
  if (accessDenied(error)) return { kind: "refused" } as const;
  if (error.status >= 400 && error.status < 500)
    return { kind: "rejected", message: error.message } as const;
  throw error;
}

/** `followBot` picks the bot's own model: cleared on a task, and named outright on a new one. */
export type TaskModelPick = TaskModel & { followBot: boolean };

/**
 * Whether Rakazo still offers a T3 model at this effort. Rakazo saves any id it is given, so each
 * write reads the connection again first and never sends a model or effort it dropped.
 */
async function stillOffered(
  client: Router,
  spaceId: string,
  model: TaskModelPick,
  live: LiveT3,
  signal: AbortSignal,
) {
  if (model.followBot) return true;
  const connections = await readModelConnections(client, spaceId, signal);
  const choice = t3CodeModels(connections, live, model).botChoice;
  return choice !== null && effortFor(choice, model.thinkingLevel) === model.thinkingLevel;
}

export type AskRequest = {
  spaceId: string;
  projectId: string;
  botId: string;
  prompt: string;
  /** null leaves the model to Rakazo. */
  model: TaskModelPick | null;
};

/**
 * Creates one task with any model named outright. The same clientNonce returns the task an
 * unanswered request created. A reply that runs another model says which instead of hiding it.
 */
export async function askBot(
  client: Router,
  request: AskRequest,
  clientNonce: string,
  live: LiveT3,
  signal: AbortSignal,
) {
  const { spaceId, projectId, botId, prompt, model } = request;
  let reply: unknown;
  try {
    if (model && !(await stillOffered(client, spaceId, model, live, signal)))
      return { kind: "unavailable" } as const;
    reply = await client.devWorkspace.tasks.create(
      {
        projectId,
        botId,
        title: taskTitle(prompt),
        initialPrompt: prompt.trim(),
        ...(model && {
          modelProvider: model.provider,
          modelId: model.modelId,
          thinkingLevel: model.thinkingLevel,
        }),
        clientNonce,
      },
      { signal, context: { spaceId } },
    );
  } catch (error) {
    return refusal(error);
  }
  const task = decodeDetail(reply);
  if (task.spaceId !== spaceId || task.projectId !== projectId || task.bot.id !== botId)
    throw new Error("Rakazo created a different task");
  return {
    kind: "created",
    taskId: task.id,
    substitute: model && substituteFor(model, task),
  } as const;
}

/** The model Rakazo runs in place of the named one, such as a workspace's fixed model. */
function substituteFor(model: ModelRef, { effectiveModel }: Detail) {
  const report = reportedModel(effectiveModel);
  return report.kind === "runs" && !sameModel(report.model, model) ? report.model : null;
}

/** Whether a task whose own choice is `own` already runs this pick, so sending it changes nothing. */
export function savesPick(own: TaskModel | null, pick: TaskModelPick) {
  if (pick.followBot) return own === null;
  return sameModel(own, pick) && own?.thinkingLevel === pick.thinkingLevel;
}

/** Saves the model and effort of a task's next turn and starts nothing. */
export async function setTaskModel(
  client: Router,
  { spaceId, taskId }: { spaceId: string; taskId: string },
  model: TaskModelPick,
  live: LiveT3,
  signal: AbortSignal,
) {
  const options = { signal, context: { spaceId } };
  const saved = model.followBot
    ? { modelProvider: null, modelId: null, thinkingLevel: null }
    : {
        modelProvider: model.provider,
        modelId: model.modelId,
        thinkingLevel: model.thinkingLevel,
      };
  let reply: unknown;
  try {
    if (!(await stillOffered(client, spaceId, model, live, signal)))
      return { kind: "unavailable" } as const;
    reply = await client.devWorkspace.tasks.update({ taskId, ...saved }, options);
  } catch (error) {
    return refusal(error);
  }
  const task = decodeDetail(reply);
  if (
    task.id !== taskId ||
    task.spaceId !== spaceId ||
    task.modelProvider !== saved.modelProvider ||
    task.modelId !== saved.modelId ||
    task.thinkingLevel !== saved.thinkingLevel
  )
    throw new Error("Rakazo saved a different model");
  return {
    kind: "saved",
    version: task.version,
    substitute: substituteFor(model, task),
  } as const;
}

export async function approvePlan(
  client: Router,
  spaceId: string,
  approval: PlanApproval,
  signal: AbortSignal,
) {
  const { taskId, planVersion, workspaceGeneration } = approval;
  const options = { signal, context: { spaceId } };
  try {
    for (const grant of approval.grants)
      await client.devWorkspace.plans.approve(
        { taskId, planVersion, workspaceGeneration, ...grant },
        options,
      );
    // Rakazo refuses a go-ahead while the bot asks; the answer resumes it.
    if (approval.besideQuestion) return { kind: "approved" } as const;
    await client.threads.send(
      {
        devTaskId: taskId,
        expectedThreadId: approval.threadId,
        text: goAhead(planVersion),
        clientNonce: approval.continueNonce,
      },
      options,
    );
  } catch (error) {
    return refusal(error);
  }
  return { kind: "approved" } as const;
}

type ChatTarget = { spaceId: string; taskId: string; threadId: string };

/** Says something in a task's own chat. The same clientNonce never says it twice. */
export async function sendMessage(
  client: Router,
  { spaceId, taskId, threadId }: ChatTarget,
  text: string,
  clientNonce: string,
) {
  try {
    await client.threads.send(
      { devTaskId: taskId, expectedThreadId: threadId, text, clientNonce },
      { context: { spaceId } },
    );
  } catch (error) {
    return refusal(error);
  }
  return { kind: "sent" } as const;
}

export type Answer =
  | { kind: "words"; text: string }
  | { kind: "accept"; values: FormValues }
  | { kind: "decline" };

export async function answerQuestion(
  client: Router,
  { spaceId, taskId, threadId }: ChatTarget,
  { messageId, runId }: Pick<Question, "messageId" | "runId">,
  answer: Answer,
) {
  const options = { context: { spaceId } };
  try {
    if (answer.kind === "words")
      await client.threads.answer(
        { devTaskId: taskId, expectedThreadId: threadId, runId, messageId, answer: answer.text },
        options,
      );
    else
      await client.threads.answerToolQuestion(
        {
          devTaskId: taskId,
          messageId,
          action: answer.kind,
          ...(answer.kind === "accept" ? { values: answer.values } : {}),
        },
        options,
      );
  } catch (error) {
    return refusal(error);
  }
  return { kind: "sent" } as const;
}

export async function readOlderMessages(
  client: Router,
  { spaceId, taskId, threadId }: ChatTarget,
  before: number,
) {
  const page = olderPage(
    threadId,
    await client.threads.messages({ devTaskId: taskId, before }, { context: { spaceId } }),
  );
  if (!page) throw new Error("Rakazo answered with another chat");
  return page;
}

/**
 * Rakazo saves the key before it accepts, so a retry with the same key never accepts twice and may
 * only report that nothing was accepted.
 */
export async function acceptChange(
  client: Router,
  spaceId: string,
  target: { taskId: string; candidateId: string },
  operationKey: string,
  signal: AbortSignal,
) {
  let reply: unknown;
  try {
    reply = await client.devWorkspace.candidates.accept(
      { ...target, operationKey },
      { signal, context: { spaceId } },
    );
  } catch (error) {
    return refusal(error);
  }
  const detail = decodeDetail(reply);
  const { candidates = [] } = decodeCandidates(reply);
  // Another change or a reset can replace this one before the reply, and it stays in the list.
  const candidate = [detail.activeCandidate, ...candidates].find(
    (saved) => saved?.id === target.candidateId,
  );
  if (detail.id !== target.taskId || !candidate)
    throw new Error("Rakazo answered without this change");
  if (candidate.acceptedRef === null || candidate.acceptedAt === null)
    return { kind: "unaccepted" } as const;
  return {
    kind: "accepted",
    branch: branchName(candidate.acceptedRef),
    commit: candidate.acceptedCommit,
    branchGone: candidate.acceptedRefState === "gone",
  } as const;
}

/**
 * The account the browser's cookies act as. Null when Rakazo names none, because nobody is signed
 * in or every workspace the account can open is paused.
 */
export async function readAccount(client: Router, signal: AbortSignal) {
  async function nameIn(spaceId: string | null) {
    const reply = await client.me(undefined, { signal, context: { spaceId } });
    return isAccount(reply) ? reply.userId : null;
  }
  try {
    return await nameIn(null).catch(async (error: unknown) => {
      if (!(error instanceof ORPCError) || error.status !== 403) throw error;
      // A paused workspace names nobody, but it still lists the ones that can.
      const { spaces } = decodeNavigation(
        await client.spaces.list(undefined, { signal, context: { spaceId: null } }),
      );
      const active = spaces.find((space) => !space.paused);
      return active ? nameIn(active.id) : null;
    });
  } catch (error) {
    if (accessDenied(error)) return null;
    throw error;
  }
}

export type RakazoState =
  | { kind: "loading" | "offline" | "dropped" | "silent" }
  /** Rakazo also refuses a session that is still valid, such as one in a paused workspace. */
  | { kind: "denied"; sessionEnded: boolean }
  | { kind: "ready"; data: ProjectRead };

export function outdateNewTaskModels(shown: RakazoState): RakazoState {
  if (shown.kind !== "ready") return shown;
  return {
    kind: "ready",
    data: { ...shown.data, newTaskModelsOutdated: shown.data.reportsModels },
  };
}

export function outdatePage(shown: RakazoState): RakazoState {
  const outdated = outdateNewTaskModels(shown);
  if (outdated.kind !== "ready") return outdated;
  return { kind: "ready", data: { ...outdated.data, outdated: outdated.data.task !== undefined } };
}

export function withdrawTask(shown: RakazoState, taskId: string): RakazoState {
  if (shown.kind !== "ready" || shown.data.task?.id !== taskId) return shown;
  return { kind: "ready", data: { ...shown.data, task: undefined, evidence: null, chat: null } };
}

function sameRow(before: RakazoTask, now: RakazoTask) {
  return (
    before.id === now.id &&
    before.bot.id === now.bot.id &&
    before.phase === now.phase &&
    before.hasAnswer === now.hasAnswer &&
    before.workspaceGeneration === now.workspaceGeneration &&
    before.activePlanVersion === now.activePlanVersion &&
    before.activeCandidateId === now.activeCandidateId
  );
}

export function showList(shown: RakazoState, list: ProjectList): RakazoState {
  const { task } = list;
  const last = shown.kind === "ready" && shown.data.requestedId === task?.id ? shown.data : null;
  if (!last?.task || !task || (!last.outdated && sameRow(last.task, task)))
    return { kind: "ready", data: withTask(list, last ?? unread) };
  // A lost approval leaves the plan on offer, or the task stopped once its grant has landed.
  const wentOn =
    last.wentOn ||
    !["plan_ready", "stopped"].includes(task.phase) ||
    task.activePlanVersion !== last.task.activePlanVersion;
  return { kind: "ready", data: { ...last, ...list, task: last.task, outdated: true, wentOn } };
}

function accessDenied(error: unknown) {
  return error instanceof ORPCError && [401, 403].includes(error.status);
}

// Rakazo sends these when a main model, a deployment's default or a workspace's fixed model changes,
// each of which can change what a new task runs on. "projects" can only when it turns Projects on.
const CAPABILITY_SIGNALS = new Set(["preferences", "deploymentModel", "capabilities"]);

function sameBotModels(before: ProjectList["bots"], now: ProjectList["bots"]) {
  const models = (bots: ProjectList["bots"]) =>
    JSON.stringify(bots.map(({ id, model }) => [id, model]).sort());
  return models(before) === models(now);
}

function coalescedReads(
  read: () => Promise<void>,
  signal: AbortSignal,
  fail: (error: unknown) => void | Promise<void>,
  startAfter = Promise.resolve(),
) {
  let newest = startAfter;
  let waiting = false;
  let reading = false;
  return {
    newest: () => newest,
    isWaiting: () => waiting,
    isReading: () => reading,
    request() {
      if (!waiting) {
        waiting = true;
        newest = newest
          .then(async () => {
            waiting = false;
            if (signal.aborted) return;
            reading = true;
            await read();
            reading = false;
          })
          .catch(fail);
      }
      return newest;
    },
  };
}

// Rakazo sends a frame at least every 20 seconds, so a longer silence can be a dead connection.
const STREAM_SILENCE_MS = 30_000;
// When Rakazo can't follow its own changes, it stays quiet for 30 seconds before it ends the stream.
const ANNOUNCEMENT_TIMEOUT_MS = 1_000;
// Signals of a kind Rakazo can't follow are lost until then. A stream that lives longer has a kind
// this Rakazo never sends.
const FAILED_KIND_MS = 35_000;

export function wallClock() {
  // oxlint-disable-next-line effecttsgo/global-date -- plain promises, and a monotonic clock can stop while the computer sleeps
  return Date.now();
}

type Watcher = {
  streamOpened: () => void;
  signalled: (type: string) => void;
  capabilitiesChanged: () => void;
  failed: (error: unknown) => void;
};

function untilOverdue(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(STREAM_SILENCE_MS)]);
}

function openSignals(client: Router, spaceId: string, silent: () => void) {
  const closed = new AbortController();
  const { signal } = closed;
  const known = capabilitiesReadBy(client);
  const unannounced = new Set(CAPABILITY_SIGNALS);
  const announced = Promise.withResolvers<void>();
  AbortSignal.timeout(ANNOUNCEMENT_TIMEOUT_MS).addEventListener("abort", () => announced.resolve());
  let watcher: Watcher | null = null;
  let streamIsOpen = false;
  let listed: ProjectList | null = null;
  let heardAt = 0;
  let everSpoke = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  function heard() {
    heardAt = wallClock();
    clearTimeout(deadline);
    // oxlint-disable-next-line effecttsgo/global-timers -- this reader is plain promises, without an Effect runtime
    deadline = setTimeout(replace, STREAM_SILENCE_MS);
  }
  const isSilent = () => wallClock() - heardAt >= STREAM_SILENCE_MS;
  function replace() {
    if (signal.aborted) return;
    if (!everSpoke) return fail(new Error("Rakazo opened no stream"));
    close();
    silent();
  }
  function markOutdated() {
    const last = known.get(spaceId);
    if (last) last.outdated = true;
  }
  function close() {
    if (signal.aborted) return;
    markOutdated();
    clearTimeout(deadline);
    closed.abort();
  }
  function fail(error: unknown) {
    if (signal.aborted) return;
    close();
    watcher?.failed(error);
  }
  const capabilities = coalescedReads(
    async () => {
      const last = known.get(spaceId);
      const read = await readCapabilities(client, spaceId, untilOverdue(signal));
      if (signal.aborted) return;
      known.set(spaceId, { read, outdated: capabilities.isWaiting() || unannounced.size > 0 });
      if (last && (last.outdated || JSON.stringify(last.read) !== JSON.stringify(read)))
        watcher?.capabilitiesChanged();
    },
    signal,
    fail,
    announced.promise,
  );
  function outdateCapabilities() {
    markOutdated();
    return capabilities.request();
  }
  async function follow() {
    const stream = await client.notifications.subscribe(undefined, {
      signal,
      context: { spaceId },
    });
    if (signal.aborted) return;
    streamIsOpen = true;
    const openedAt = wallClock();
    watcher?.streamOpened();
    for await (const { type } of stream) {
      if (signal.aborted) return;
      everSpoke = true;
      heard();
      const neverSent = unannounced.size > 0 && heardAt - openedAt >= FAILED_KIND_MS;
      if (neverSent) unannounced.clear();
      if (neverSent || CAPABILITY_SIGNALS.has(type)) void outdateCapabilities();
      unannounced.delete(type);
      if (!unannounced.size) announced.resolve();
      watcher?.signalled(type);
    }
    fail(null);
  }
  heard();
  void follow().catch(fail);
  return {
    close,
    replaceIfSilent() {
      const silentNow = isSilent();
      if (silentNow) replace();
      return silentNow;
    },
    outdateCapabilities,
    hasSpoken: () => everSpoke,
    stillCovers: (nextClient: Router, nextSpaceId: string) =>
      !signal.aborted &&
      client === nextClient &&
      spaceId === nextSpaceId &&
      listed !== null &&
      !isSilent(),
    knownCapabilities: () =>
      (known.has(spaceId) ? Promise.resolve() : capabilities.newest()).then(
        () => known.get(spaceId) ?? null,
      ),
    listed: () => listed,
    setListed(list: ProjectList) {
      listed = list;
    },
    attach(next: Watcher) {
      watcher = next;
      if (streamIsOpen) next.streamOpened();
      if (!capabilities.isReading()) void capabilities.request();
    },
  };
}

/**
 * The signals a page keeps from one watch to the next. Rakazo opens every stream by saying that
 * anything may have changed, so a new stream for each selection would outdate all the page knows.
 */
export function workspaceSignals() {
  let open: ReturnType<typeof openSignals> | null = null;
  let silent = () => {};
  return {
    whenSilent(next: () => void) {
      silent = next;
    },
    follow(client: Router, spaceId: string) {
      if (!open?.stillCovers(client, spaceId)) {
        open?.close();
        open = openSignals(client, spaceId, () => silent());
      }
      return open;
    },
    close: () => open?.close(),
    replaceIfSilent: () => open?.replaceIfSilent() ?? false,
    hasSpoken: () => open?.hasSpoken() ?? false,
  };
}

/**
 * Follows a project. `enter` settles whose it is before anything is read, and again when Rakazo
 * refuses a read, since another account may have signed in. It returns null to give up this watch.
 */
export function watchProject(
  enter: (signal: AbortSignal) => Promise<({ client: Router } & ReadRequest) | null>,
  publish: (state: RakazoState) => void,
  withdraw: (taskId: string) => void,
  showProject: (list: ProjectList) => void,
  showBroken: (broken: BrokenComputers) => void,
  signals: ReturnType<typeof workspaceSignals>,
) {
  const stopped = new AbortController();
  const failed = new AbortController();
  const signal = AbortSignal.any([stopped.signal, failed.signal]);
  signals.whenSilent(() => {
    if (signal.aborted) return;
    failed.abort();
    publish({ kind: "silent" });
  });
  // oxlint-disable-next-line effecttsgo/global-timers -- this reader is plain promises, without an Effect runtime
  const readDeadline = setTimeout(
    () => void fail(new Error("Rakazo didn't answer")),
    STREAM_SILENCE_MS,
  );
  signal.addEventListener("abort", () => clearTimeout(readDeadline));
  function show(data: ProjectRead) {
    clearTimeout(readDeadline);
    publish({ kind: "ready", data });
  }
  function end(error: unknown) {
    if (stopped.signal.aborted) return;
    signals.close();
    const sessionEnded = error instanceof ORPCError && error.status === 401;
    if (error instanceof TaskDropped) publish({ kind: "dropped" });
    else if (accessDenied(error)) publish({ kind: "denied", sessionEnded });
    else publish({ kind: "offline" });
  }
  async function fail(error: unknown) {
    if (signal.aborted) return;
    failed.abort();
    signals.close();
    if (!accessDenied(error)) return end(error);
    try {
      if (await enter(untilOverdue(stopped.signal))) end(error);
    } catch (enterError) {
      end(enterError);
    }
  }
  // Settle the workspace before any other call, so every read and the stream act in the same one.
  async function start({ client, selection: chosen, skipTask }: { client: Router } & ReadRequest) {
    const spaceId =
      chosen.spaceId ??
      decodeNavigation(await client.spaces.list(undefined, { signal, context: { spaceId: null } }))
        .current.id;
    let selection = { ...chosen, spaceId };
    if (signal.aborted) return;
    const space = signals.follow(client, spaceId);
    // Model connections change in Rakazo's settings; focus and reconnect read them again.
    const connections = readModelConnections(client, spaceId, signal);
    const lastRead = new Map<string, ReturnType<typeof decodeComputer>>();
    let opening: { list: ProjectList; row: RakazoTask; outdated: AbortController } | null = null;
    const lists = coalescedReads(refreshList, signal, fail);
    const refresh = () => void lists.request();
    const computerChecks = coalescedReads(
      async () => {
        await lists.newest();
        if (signal.aborted) return;
        const computers = await readBrokenComputers(
          client,
          spaceId,
          space.listed()?.bots ?? [],
          lastRead,
          signal,
        );
        if (!signal.aborted) showBroken({ spaceId, computers });
      },
      signal,
      fail,
    );
    async function refreshList() {
      const listing = space.knownCapabilities();
      const read = await readList(
        client,
        selection,
        signal,
        listing.then((last) => last?.read ?? null),
        connections,
      );
      const newTaskModelsOutdated = read.reportsModels && (await listing)?.outdated === true;
      if (signal.aborted) return;
      const list = { ...read, newTaskModelsOutdated };
      const listed = space.listed();
      const projectsTurnedOn = listed?.projectAccessDenied && !list.projectAccessDenied;
      const reportOutdated =
        projectsTurnedOn || (listed !== null && !sameBotModels(listed.bots, list.bots));
      space.setListed(list);
      if (reportOutdated) {
        await space.outdateCapabilities();
        refresh();
        return;
      }
      if (selection.projectId === undefined && list.project)
        selection = { spaceId, projectId: list.project.id };
      const task = skipTask ? undefined : list.task;
      if (opening && !(task && sameRow(opening.row, task))) {
        opening.outdated.abort();
        opening = null;
      }
      if (!task) {
        show(withTask(list, { ...unread, requestedId: selection.taskId }));
        return;
      }
      showProject(list);
      if (opening) opening.list = list;
      else void openTask(list, task);
    }
    async function openTask(list: ProjectList, row: RakazoTask) {
      const outdated = new AbortController();
      const current = AbortSignal.any([signal, outdated.signal]);
      const reading = { list, row, outdated };
      opening = reading;
      try {
        const read = await readTask(client, spaceId, row, current, withdraw);
        await lists.newest();
        if (current.aborted) return;
        opening = null;
        const readAgain = reading.list !== list;
        if (read.evidence || !readAgain) show(withTask(reading.list, read));
        if (readAgain) void openTask(reading.list, row);
      } catch (error) {
        if (!current.aborted) void fail(error);
      }
    }
    space.attach({
      // Cover writes between the initial read and establishing the subscription.
      streamOpened() {
        refresh();
        void computerChecks.request();
      },
      signalled(type) {
        if (CAPABILITY_SIGNALS.has(type) || ["projects", "runs", "roster"].includes(type))
          refresh();
        if (["computerUpdates", "runs", "roster"].includes(type)) void computerChecks.request();
      },
      capabilitiesChanged: refresh,
      failed: (error) => void fail(error),
    });
    refresh();
  }
  void enter(stopped.signal).then(
    (entered) => {
      if (entered) return start(entered).catch(fail);
      clearTimeout(readDeadline);
      if (!stopped.signal.aborted) signals.close();
    },
    (error) => {
      if (signal.aborted) return;
      failed.abort();
      end(error);
    },
  );
  return () => stopped.abort();
}
