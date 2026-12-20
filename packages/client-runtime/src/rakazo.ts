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
    }),
  ),
);

export function workspaceBots(raw: unknown) {
  return decodeRoster(raw).map(({ id, name, status, runErrorId }) => {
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
    return { id, name, state: state() };
  });
}

const Project = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  defaultBaseRef: Schema.String,
});
const Task = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  title: Schema.String,
  bot: Schema.Struct({ id: Schema.String, name: Schema.String }),
  phase: Schema.String,
  workspaceGeneration: Schema.Number,
  activeCandidateId: Schema.NullOr(Schema.String),
  activePlanVersion: Schema.Number,
});
const Detail = Schema.Struct({
  ...Task.fields,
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
const decodeProjects = Schema.decodeUnknownSync(Schema.Array(Project));
const decodeTasks = Schema.decodeUnknownSync(Schema.Array(Task));
const Workspace = Schema.Struct({ id: Schema.String, name: Schema.String });
// Rakazo calls a workspace a Space. `current` is the one the request acted in, with its roster.
const decodeNavigation = Schema.decodeUnknownSync(
  Schema.Struct({
    current: Schema.Struct({ ...Workspace.fields, bots: Schema.Unknown }),
    spaces: Schema.Array(Workspace),
  }),
);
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
/** null only asks which workspace the session opens. */
type WorkspaceContext = { spaceId: string | null };
type Read<Input, Output = unknown> = Client<WorkspaceContext, Input, Output, unknown>;
type Router = {
  spaces: { list: Read<undefined> };
  devWorkspace: {
    projects: { list: Read<Record<never, never>> };
    tasks: { list: Read<{ projectId: string }>; get: Read<{ taskId: string }> };
  };
  notifications: { subscribe: Read<undefined, AsyncIterable<{ type: string }>> };
};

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

export function rakazoClient(
  origin: string,
  requestFromBrowser: typeof fetch,
  apiOrigin?: string,
  desktop?: { url: string; token: string },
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

export function taskGroup(task: RakazoTask) {
  switch (task.phase) {
    case "working":
    case "planning":
    case "checking":
      return "active";
    case "accepted":
    case "archived":
      return "closed";
    default:
      return "attention";
  }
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
  if (!candidate) {
    const plan = detail.plans.find(
      (plan) =>
        plan.taskId === row.id &&
        plan.workspaceGeneration === row.workspaceGeneration &&
        plan.version === row.activePlanVersion &&
        (plan.status === "draft" || plan.status === "approved"),
    );
    if (plan) return { kind: "plan", plan } as const;
    return { kind: "empty" } as const;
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
  return {
    kind: "current",
    sequence: candidate.sequence,
    patch: candidate.patchText,
    checks: [...checks.values()],
  } as const;
}

export type RakazoSelection = { spaceId?: string; projectId?: string; taskId?: string };

export async function readProject(
  client: Router,
  selection: RakazoSelection & { spaceId: string },
  signal: AbortSignal,
) {
  const options = { signal, context: { spaceId: selection.spaceId } };
  const api = client.devWorkspace;
  const [navigation, accessibleProjects] = await Promise.all([
    client.spaces.list(undefined, options).then(decodeNavigation),
    api.projects
      .list({}, options)
      .then(decodeProjects)
      .catch((error: unknown) => {
        // Projects is an optional lab. A viewer can still have access to the bot roster.
        if (error instanceof ORPCError && error.status === 403) return null;
        throw error;
      }),
  ]);
  const projects = accessibleProjects ?? [];
  const project =
    selection.projectId === undefined
      ? projects[0]
      : projects.find((p) => p.id === selection.projectId);
  const tasks = project
    ? decodeTasks(await api.tasks.list({ projectId: project.id }, options)).filter(
        (t) => t.projectId === project.id,
      )
    : [];
  const task = tasks.find((t) => t.id === selection.taskId);
  const evidence = task
    ? currentEvidence(task, await api.tasks.get({ taskId: task.id }, options))
    : null;
  return {
    workspace: { id: navigation.current.id, name: navigation.current.name },
    workspaces: navigation.spaces,
    bots: workspaceBots(navigation.current.bots),
    projects,
    projectAccessDenied: accessibleProjects === null,
    project,
    tasks,
    task,
    evidence,
    requestedId: selection.taskId,
  };
}

export type RakazoState =
  | { kind: "loading" | "offline" | "denied" }
  | { kind: "ready"; data: Awaited<ReturnType<typeof readProject>> };

export function watchProject(
  client: Router,
  chosen: RakazoSelection,
  publish: (state: RakazoState) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  function fail(error: unknown) {
    if (signal.aborted) return;
    controller.abort();
    publish({
      kind: error instanceof ORPCError && [401, 403].includes(error.status) ? "denied" : "offline",
    });
  }
  // Settle the workspace before any other call, so every read and the stream act in the same one.
  async function start() {
    const spaceId =
      chosen.spaceId ??
      decodeNavigation(await client.spaces.list(undefined, { signal, context: { spaceId: null } }))
        .current.id;
    let selection = { ...chosen, spaceId };
    let reading = false;
    let dirty = false;
    async function refresh() {
      dirty = true;
      if (reading || signal.aborted) return;
      reading = true;
      try {
        while (dirty && !signal.aborted) {
          dirty = false;
          const data = await readProject(client, selection, signal);
          if (signal.aborted) return;
          if (selection.projectId === undefined && data.project)
            selection = { spaceId, projectId: data.project.id };
          if (!dirty) publish({ kind: "ready", data });
        }
      } catch (error) {
        fail(error);
      } finally {
        reading = false;
      }
    }
    async function follow() {
      const stream = await client.notifications.subscribe(undefined, {
        signal,
        context: { spaceId },
      });
      if (signal.aborted) return;
      // Cover writes between the initial read and establishing the subscription.
      void refresh();
      for await (const frame of stream) {
        if (signal.aborted) return;
        if (frame.type === "projects" || frame.type === "runs" || frame.type === "roster")
          void refresh();
      }
      fail(null);
    }
    void follow().catch(fail);
    void refresh();
  }
  void start().catch(fail);
  return () => controller.abort();
}
