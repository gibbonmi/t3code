import { type Client, createORPCClient, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { Schema } from "effect";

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
const Detail = Schema.Struct({
  ...Task.fields,
  spaceId: Schema.String,
  threadId: Schema.String,
  interruptionReason: Schema.NullOr(Schema.String),
  version: Schema.Number,
  modelProvider: Schema.NullOr(Schema.String),
  modelId: Schema.NullOr(Schema.String),
  thinkingLevel: Schema.NullOr(Schema.String),
  effectiveModel: Schema.Struct({
    provider: Schema.NullOr(Schema.String),
    modelId: Schema.NullOr(Schema.String),
  }),
  reconciliation: Schema.Struct({ driftDetected: Schema.Boolean, interrupted: Schema.Boolean }),
  grants: Schema.Array(
    Schema.Struct({
      planVersion: Schema.Number,
      workspaceGeneration: Schema.Number,
      operation: Schema.String,
      status: Schema.String,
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
const decodeDetail = Schema.decodeUnknownSync(Detail);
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
// Only what shows a bot's answer. Steps, tool calls and the rest of the chat stay in Rakazo.
const isThread = Schema.is(
  Schema.Struct({
    spaceId: Schema.String,
    threadId: Schema.String,
    botId: Schema.String,
    messages: Schema.Array(
      Schema.Struct({
        seq: Schema.Number,
        role: Schema.String,
        blocks: Schema.Array(Schema.Unknown),
      }),
    ),
    activeRuns: Schema.optional(Schema.Array(Schema.Struct({ status: Schema.String }))),
  }),
);
const isTextBlock = Schema.is(Schema.Struct({ kind: Schema.Literal("text"), text: Schema.String }));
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
type Router = {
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
        modelProvider: string;
        modelId: string;
        thinkingLevel: string | null;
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
    };
  };
  threads: {
    get: Call<{ devTaskId: string }>;
    send: Call<{ devTaskId: string; expectedThreadId: string; text: string; clientNonce: string }>;
  };
  models: { credentials: Call<undefined> };
  computer: { status: Call<{ botId: string }> };
  notifications: { subscribe: Call<undefined, AsyncIterable<{ type: string }>> };
};
type PlanOperation = "workspace.write" | "workspace.check";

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
      return "active";
    case "accepted":
    case "branch_removed":
    case "archived":
      return "closed";
    default:
      return "attention";
  }
}

type Detail = typeof Detail.Type;
type Plan = Detail["plans"][number];

const ACCEPTABLE_PHASES = new Set([
  "stopped",
  "changed",
  "check_failed",
  "check_interrupted",
  "verified",
  "failed",
]);

export type ListedTask = RakazoTask & { status: string };

export function nextAction({
  status,
  activeCandidateId,
}: Pick<ListedTask, "status" | "activeCandidateId">) {
  if (activeCandidateId !== null && ACCEPTABLE_PHASES.has(status)) return "accept";
  switch (status) {
    case "asking":
      return "answer";
    case "plan_ready":
      return "approve";
    case "answered":
      return "read";
    case "planning":
    case "working":
    case "checking":
      return "wait";
    case "accepted":
    case "archived":
      return "none";
    case "new":
    case "stopped":
    case "check_interrupted":
    case "failed":
    case "interrupted":
    case "drifted":
    case "branch_removed":
      return "continue";
    default:
      return "inspect";
  }
}

export function needsDecision(row: ListedTask) {
  return ["answer", "approve", "accept"].includes(nextAction(row));
}

export type WorkspaceTasks = {
  spaceId: string;
  tasks: ReadonlyMap<string, ReadonlyArray<ListedTask> | "unreadable">;
};
export type ProjectTasks = { id: string; name: string } & (
  | { state: "listed"; tasks: ReadonlyArray<ListedTask> }
  | { state: "loading" | "unreadable" }
);

export function projectTasks(data: ProjectRead, read: WorkspaceTasks | null) {
  return data.projects.map(({ id, name }): ProjectTasks => {
    const tasks =
      id === data.project?.id
        ? data.tasks
        : read?.spaceId === data.workspace.id
          ? read.tasks.get(id)
          : undefined;
    if (!tasks) return { id, name, state: "loading" };
    if (tasks === "unreadable") return { id, name, state: "unreadable" };
    return { id, name, state: "listed", tasks };
  });
}

/**
 * The ids of the tasks that need a decision, in the order the person first saw them. New ones go
 * last and the open task stays once it is settled, so no event moves what they are reading.
 */
export function decisionOrder(
  shownIds: ReadonlyArray<string>,
  projects: ReadonlyArray<ProjectTasks>,
  openTaskId: string | undefined,
) {
  const rows = projects.flatMap((project) => (project.state === "listed" ? project.tasks : []));
  const loading = projects.some((project) => project.state === "loading");
  return [
    ...shownIds.filter((id) => {
      const row = rows.find((listed) => listed.id === id);
      return row ? id === openTaskId || needsDecision(row) : loading;
    }),
    ...rows.filter((row) => !shownIds.includes(row.id) && needsDecision(row)).map((row) => row.id),
  ];
}

function recovering(detail: Detail) {
  return detail.reconciliation.driftDetected || detail.reconciliation.interrupted;
}

/**
 * Every key comes from the plan, so a repeat replays. Rakazo's own client makes the same grant
 * keys.
 */
function planApproval(detail: Detail, plan: Plan) {
  if (detail.phase !== "plan_ready" || plan.status !== "draft" || recovering(detail)) return null;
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
    taskId: detail.id,
    threadId: detail.threadId,
    planVersion: plan.version,
    workspaceGeneration: plan.workspaceGeneration,
    grants: operations
      .filter((operation) => !grantsOf(operation, "granted") && !grantsOf(operation, "consumed"))
      .map((operation) => ({ operation, operationKey: keyOf(operation) })),
    continueNonce: `continue:${keyOf("workspace.write")}`,
  };
}
export type PlanApproval = NonNullable<ReturnType<typeof planApproval>> & {
  promptSeq: number | null;
};

/** What the task's next turn runs on, and the task's own choice; without one it follows its bot. */
function nextTurnModel(detail: Detail) {
  const { effectiveModel, modelProvider, modelId, thinkingLevel } = detail;
  return {
    version: detail.version,
    runs:
      effectiveModel.provider && effectiveModel.modelId
        ? { provider: effectiveModel.provider, modelId: effectiveModel.modelId }
        : null,
    own: modelProvider && modelId ? { provider: modelProvider, modelId, thinkingLevel } : null,
  };
}
export type NextTurn = ReturnType<typeof nextTurnModel>;

/** The next turn's model with its effort. Only the task's own choice or its bot can name one. */
export function nextTurnShown({ runs, own }: NextTurn, botModel: TaskModel | null) {
  if (!runs) return null;
  const chosen = own ?? botModel;
  return {
    ...runs,
    thinkingLevel: sameModel(chosen, runs) ? (chosen?.thinkingLevel ?? null) : null,
  };
}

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
  if (!candidate) {
    const plan = detail.plans.find(
      (plan) =>
        plan.taskId === row.id &&
        plan.workspaceGeneration === row.workspaceGeneration &&
        plan.version === row.activePlanVersion &&
        (plan.status === "draft" || plan.status === "approved"),
    );
    if (plan)
      return {
        kind: "plan",
        plan,
        approval: planApproval(detail, plan),
        interruptionReason,
        hasAnswer,
        threadId: detail.threadId,
        nextTurn,
      } as const;
    return {
      kind: "empty",
      interruptionReason,
      hasAnswer,
      threadId: detail.threadId,
      nextTurn,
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
  return {
    kind: "current",
    sequence: candidate.sequence,
    patch: candidate.patchText,
    checks: [...checks.values()],
    interruptionReason,
    hasAnswer,
    nextTurn,
    accept:
      acceptedAt === null &&
      candidate.changedFiles.length > 0 &&
      ACCEPTABLE_PHASES.has(detail.phase) &&
      !recovering(detail)
        ? { taskId: detail.id, candidateId: candidate.id }
        : null,
    accepted:
      acceptedAt !== null && acceptedRef !== null
        ? { branch: acceptedRef, commit: acceptedCommit, branchGone: acceptedRefState === "gone" }
        : null,
  } as const;
}

type ChatOwner = { spaceId: string; threadId: string; botId: string };

function taskChat(expected: ChatOwner, thread: unknown) {
  if (
    !isThread(thread) ||
    thread.spaceId !== expected.spaceId ||
    thread.threadId !== expected.threadId ||
    thread.botId !== expected.botId
  )
    return null;
  return thread;
}

function planInChat(
  { spaceId, botId }: Omit<ChatOwner, "threadId">,
  evidence: ReturnType<typeof currentEvidence>,
  thread: unknown,
) {
  if (evidence.kind !== "plan") return evidence;
  const chat = taskChat({ spaceId, threadId: evidence.threadId, botId }, thread);
  const openRuns = chat?.activeRuns?.length;
  const prompts = chat?.messages.filter((message) => message.role === "user") ?? [];
  const promptSeq =
    openRuns === 0 && prompts.length > 0 ? Math.max(...prompts.map(({ seq }) => seq)) : null;
  const approval: PlanApproval | null =
    evidence.approval && !openRuns ? { ...evidence.approval, promptSeq } : null;
  return { ...evidence, approval, promptSeq };
}

/** The bot's latest words in a task's own chat. Null for a chat of another workspace, task or bot. */
export function taskReply(expected: ChatOwner, read: unknown) {
  const thread = taskChat(expected, read);
  if (!thread) return null;
  const messages = [...thread.messages].sort((left, right) => left.seq - right.seq);
  const textOf = (message: (typeof messages)[number]) =>
    message.blocks
      .filter(isTextBlock)
      .map((block) => block.text)
      .join("\n\n")
      .trim();
  const reply = messages.findLast((message) => message.role === "bot" && textOf(message));
  const activeRuns = thread.activeRuns ?? [];
  const state = activeRuns.some(
    (run) => run.status === "waiting_input" || run.status === "waiting_takeover",
  )
    ? "asking"
    : activeRuns.length
      ? "working"
      : null;
  return { text: reply ? textOf(reply) : null, state } as const;
}

// Rakazo keeps a task it only answered "new", so no other phase can read as answered.
function taskStatus(
  row: RakazoTask,
  evidence: ReturnType<typeof currentEvidence> | null,
  chatState: NonNullable<ReturnType<typeof taskReply>>["state"],
) {
  // The list says accepted either way. Only the open task says whether its branch still exists.
  if (row.phase === "accepted" && evidence?.kind === "current" && evidence.accepted?.branchGone)
    return "branch_removed";
  if (row.phase !== "new" || evidence?.kind === "changed") return row.phase;
  if (chatState) return chatState;
  return (evidence ?? row).hasAnswer ? "answered" : "new";
}

export type RakazoSelection = {
  spaceId?: string;
  projectId?: string;
  taskId?: string;
};
export type ReadRequest = { selection: RakazoSelection; skipTask?: boolean };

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

function readAuthorizedRepositories(client: Router, spaceId: string, signal: AbortSignal) {
  return client.devWorkspace
    .capabilities(undefined, { signal, context: { spaceId } })
    .then((raw) => decodeCapabilities(raw).authorizedRepositories, projectsRefused);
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
const PROJECT_READS = 2;
const PROJECT_READ_TIMEOUT_MS = 10_000;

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
type ProjectRead = ReturnType<typeof withTask>;
type TaskRead = {
  evidence: ReturnType<typeof planInChat> | null;
  reply: ReturnType<typeof taskReply>;
  requestedId: string | undefined;
};
const unread: TaskRead = { evidence: null, reply: null, requestedId: undefined };

async function readTasks(
  client: Router,
  projectId: string,
  options: { signal: AbortSignal; context: { spaceId: string } },
) {
  const rows = decodeTasks(await client.devWorkspace.tasks.list({ projectId }, options));
  return rows
    .filter((row) => row.projectId === projectId)
    .map((row) => ({ ...row, status: taskStatus(row, null, null) }));
}

async function readWorkspaceTasks(
  client: Router,
  spaceId: string,
  list: ProjectList,
  signal: AbortSignal,
): Promise<WorkspaceTasks> {
  const tasks = new Map<string, ReadonlyArray<ListedTask> | "unreadable">();
  if (list.project) tasks.set(list.project.id, list.tasks);
  const queue = list.projects.filter(({ id }) => id !== list.project?.id).values();
  async function readRest() {
    for (const { id } of queue) {
      if (signal.aborted) return;
      const options = {
        signal: AbortSignal.any([signal, AbortSignal.timeout(PROJECT_READ_TIMEOUT_MS)]),
        context: { spaceId },
      };
      tasks.set(id, await readTasks(client, id, options).catch(() => "unreadable" as const));
    }
  }
  await Promise.all(Array.from({ length: PROJECT_READS }, readRest));
  return { spaceId, tasks };
}

async function readList(
  client: Router,
  selection: RakazoSelection & { spaceId: string },
  signal: AbortSignal,
  authorized = readAuthorizedRepositories(client, selection.spaceId, signal),
  connections = readModelConnections(client, selection.spaceId, signal),
) {
  const options = { signal, context: { spaceId: selection.spaceId } };
  const api = client.devWorkspace;
  const [navigation, savedProjects, authorizedRepositories, modelConnections] = await Promise.all([
    client.spaces.list(undefined, options).then(decodeNavigation),
    api.projects
      .list({ includeArchived: true }, options)
      .then(decodeProjects)
      .catch(projectsRefused),
    authorized,
    connections,
  ]);
  if (navigation.current.id !== selection.spaceId)
    throw new Error("Rakazo answered for another workspace");
  const projects = savedProjects?.filter((p) => p.archivedAt === null) ?? [];
  const availableRepositories = savedProjects
    ? (authorizedRepositories ?? []).flatMap((repository): AvailableRepository[] => {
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
  const tasks = project ? await readTasks(client, project.id, options) : [];
  return {
    workspace: { id: navigation.current.id, name: navigation.current.name },
    workspaces: navigation.spaces,
    bots: workspaceBots(navigation.current.bots),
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
    // The reply only adds to the task, so a failed read leaves the rest in place.
    client.threads.get({ devTaskId: row.id }, options).catch(() => null),
  ]);
  const evidence = opened && planInChat({ spaceId, botId: row.bot.id }, opened, thread);
  const reply =
    evidence?.kind === "empty"
      ? taskReply({ spaceId, threadId: evidence.threadId, botId: row.bot.id }, thread)
      : null;
  return { evidence, reply, requestedId: row.id };
}

function withTask(list: ProjectList, { evidence, reply, requestedId }: TaskRead) {
  const task =
    list.task && evidence
      ? { ...list.task, status: taskStatus(list.task, evidence, reply?.state ?? null) }
      : undefined;
  return {
    ...list,
    tasks: task ? list.tasks.map((row) => (row.id === task.id ? task : row)) : list.tasks,
    task,
    evidence,
    reply,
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
function refusal(error: unknown) {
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
  model: TaskModelPick;
};

/**
 * Creates one task with the model named outright. The same clientNonce returns the task an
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
    if (!(await stillOffered(client, spaceId, model, live, signal)))
      return { kind: "unavailable" } as const;
    reply = await client.devWorkspace.tasks.create(
      {
        projectId,
        botId,
        title: taskTitle(prompt),
        initialPrompt: prompt.trim(),
        modelProvider: model.provider,
        modelId: model.modelId,
        thinkingLevel: model.thinkingLevel,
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
  return { kind: "created", taskId: task.id, substitute: substituteFor(model, task) } as const;
}

/** The model Rakazo runs in place of the named one, such as a workspace's fixed model. */
function substituteFor(model: ModelRef, { effectiveModel: runs }: Detail) {
  return runs.provider === model.provider && runs.modelId === model.modelId ? null : runs;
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
    await client.threads.send(
      {
        devTaskId: taskId,
        expectedThreadId: approval.threadId,
        // oxlint-disable-next-line t3code/no-untranslated-copy -- the bot reads it; Rakazo's own client sends the same words
        text: `Plan v${planVersion} is approved. Continue implementing the approved plan.`,
        clientNonce: approval.continueNonce,
      },
      options,
    );
  } catch (error) {
    return refusal(error);
  }
  return { kind: "approved" } as const;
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
    branch: candidate.acceptedRef,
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
  | { kind: "loading" | "offline" | "dropped" }
  /** Rakazo also refuses a session that is still valid, such as one in a paused workspace. */
  | { kind: "denied"; sessionEnded: boolean }
  | { kind: "ready"; data: ProjectRead };

export function withdrawTask(shown: RakazoState, taskId: string): RakazoState {
  if (shown.kind !== "ready" || shown.data.task?.id !== taskId) return shown;
  return { kind: "ready", data: { ...shown.data, task: undefined, evidence: null, reply: null } };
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
  showTasks: (tasks: WorkspaceTasks) => void,
) {
  const stopped = new AbortController();
  const failed = new AbortController();
  const signal = AbortSignal.any([stopped.signal, failed.signal]);
  function end(error: unknown) {
    if (stopped.signal.aborted) return;
    const sessionEnded = error instanceof ORPCError && error.status === 401;
    if (error instanceof TaskDropped) publish({ kind: "dropped" });
    else if (accessDenied(error)) publish({ kind: "denied", sessionEnded });
    else publish({ kind: "offline" });
  }
  async function fail(error: unknown) {
    if (signal.aborted) return;
    failed.abort();
    if (!accessDenied(error)) return end(error);
    try {
      if (await enter(stopped.signal)) end(error);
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
    // Listing repositories inspects each checkout, so only a projects signal asks again.
    let authorized: ReturnType<typeof readAuthorizedRepositories> | undefined;
    // Model connections change in Rakazo's settings; focus and reconnect read them again.
    const connections = readModelConnections(client, spaceId, signal);
    let newestList = Promise.resolve();
    let listWaiting = false;
    let bots: ProjectList["bots"] = [];
    const lastRead = new Map<string, ReturnType<typeof decodeComputer>>();
    let newestCheck = Promise.resolve();
    let checkWaiting = false;
    let newestSweep = Promise.resolve();
    let unswept: ProjectList | null = null;
    let opening: { list: ProjectList; row: RakazoTask; outdated: AbortController } | null = null;
    function refresh() {
      if (listWaiting) return;
      listWaiting = true;
      newestList = newestList.then(refreshList).catch(fail);
    }
    function checkComputers() {
      if (checkWaiting) return;
      checkWaiting = true;
      newestCheck = newestCheck.then(async () => {
        checkWaiting = false;
        await newestList;
        if (signal.aborted) return;
        const computers = await readBrokenComputers(client, spaceId, bots, lastRead, signal);
        if (!signal.aborted) showBroken({ spaceId, computers });
      });
    }
    function listWorkspace(list: ProjectList) {
      const waiting = unswept !== null;
      unswept = list;
      if (waiting) return;
      newestSweep = newestSweep.then(async () => {
        const newest = unswept;
        unswept = null;
        if (!newest || signal.aborted) return;
        const tasks = await readWorkspaceTasks(client, spaceId, newest, signal);
        if (!signal.aborted) showTasks(tasks);
      });
    }
    async function refreshList() {
      listWaiting = false;
      if (signal.aborted) return;
      authorized ??= readAuthorizedRepositories(client, spaceId, signal);
      const list = await readList(client, selection, signal, authorized, connections);
      if (signal.aborted) return;
      bots = list.bots;
      listWorkspace(list);
      if (selection.projectId === undefined && list.project)
        selection = { spaceId, projectId: list.project.id };
      const task = skipTask ? undefined : list.task;
      if (opening && !(task && sameRow(opening.row, task))) {
        opening.outdated.abort();
        opening = null;
      }
      if (!task) {
        const data = withTask(list, { ...unread, requestedId: selection.taskId });
        publish({ kind: "ready", data });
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
        await newestList;
        if (current.aborted) return;
        opening = null;
        const readAgain = reading.list !== list;
        if (read.evidence || !readAgain)
          publish({ kind: "ready", data: withTask(reading.list, read) });
        if (readAgain) void openTask(reading.list, row);
      } catch (error) {
        if (!current.aborted) void fail(error);
      }
    }
    async function follow() {
      const stream = await client.notifications.subscribe(undefined, {
        signal,
        context: { spaceId },
      });
      if (signal.aborted) return;
      // Cover writes between the initial read and establishing the subscription.
      refresh();
      checkComputers();
      for await (const frame of stream) {
        if (signal.aborted) return;
        if (frame.type === "projects") authorized = undefined;
        if (frame.type === "projects" || frame.type === "runs" || frame.type === "roster")
          refresh();
        if (frame.type === "computerUpdates" || frame.type === "runs" || frame.type === "roster")
          checkComputers();
      }
      void fail(null);
    }
    void follow().catch(fail);
    refresh();
  }
  void enter(stopped.signal).then((entered) => entered && start(entered).catch(fail), end);
  return () => stopped.abort();
}
