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
export type RakazoProject = typeof Project.Type;
/** An authorized repository with no open project in the workspace. An archived one keeps its saved name and pinned base. */
export type AvailableRepository = {
  repositoryKey: string;
  name: string;
  defaultBaseRef: string;
  archived: { defaultBaseCommit: string } | null;
};
/** null only asks which workspace the session opens. */
type WorkspaceContext = { spaceId: string | null };
type Call<Input, Output = unknown> = Client<WorkspaceContext, Input, Output, unknown>;
type Router = {
  spaces: { list: Call<undefined> };
  devWorkspace: {
    capabilities: Call<undefined>;
    projects: {
      list: Call<{ includeArchived: true }>;
      create: Call<{ repositoryKey: string; name: string; defaultBaseRef: string }>;
    };
    tasks: { list: Call<{ projectId: string }>; get: Call<{ taskId: string }> };
  };
  notifications: { subscribe: Call<undefined, AsyncIterable<{ type: string }>> };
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

// Projects is an optional lab. A viewer can still have access to the bot roster.
function projectsRefused(error: unknown): null {
  if (error instanceof ORPCError && error.status === 403) return null;
  throw error;
}

function readAuthorizedRepositories(client: Router, spaceId: string, signal: AbortSignal) {
  return client.devWorkspace
    .capabilities(undefined, { signal, context: { spaceId } })
    .then((raw) => decodeCapabilities(raw).authorizedRepositories, projectsRefused);
}

export async function readProject(
  client: Router,
  selection: RakazoSelection & { spaceId: string },
  signal: AbortSignal,
  authorized = readAuthorizedRepositories(client, selection.spaceId, signal),
) {
  const options = { signal, context: { spaceId: selection.spaceId } };
  const api = client.devWorkspace;
  const [navigation, savedProjects, authorizedRepositories] = await Promise.all([
    client.spaces.list(undefined, options).then(decodeNavigation),
    api.projects
      .list({ includeArchived: true }, options)
      .then(decodeProjects)
      .catch(projectsRefused),
    authorized,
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
            archived: { defaultBaseCommit: saved.defaultBaseCommit },
          },
        ];
      })
    : [];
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
    projectAccessDenied: savedProjects === null,
    availableRepositories,
    project,
    tasks,
    task,
    evidence,
    requestedId: selection.taskId,
  };
}

/**
 * Saves one authorized repository as a project of this workspace and starts nothing.
 * Rakazo keeps one project per repository, so a retry returns the project an unanswered
 * request saved, and an archived project comes back at its original pinned base.
 */
export async function importRepository(
  client: Router,
  spaceId: string,
  repository: AvailableRepository,
  signal: AbortSignal,
) {
  let reply: unknown;
  try {
    reply = await client.devWorkspace.projects.create(
      {
        repositoryKey: repository.repositoryKey,
        name: repository.name,
        defaultBaseRef: repository.defaultBaseRef,
      },
      { signal, context: { spaceId } },
    );
  } catch (error) {
    if (error instanceof ORPCError && (error.status === 401 || error.status === 403))
      return { kind: "refused" } as const;
    throw error;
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
    // Listing repositories inspects each checkout, so only a projects signal asks again.
    let authorized: ReturnType<typeof readAuthorizedRepositories> | undefined;
    let reading = false;
    let dirty = false;
    async function refresh() {
      dirty = true;
      if (reading || signal.aborted) return;
      reading = true;
      try {
        while (dirty && !signal.aborted) {
          dirty = false;
          authorized ??= readAuthorizedRepositories(client, spaceId, signal);
          const data = await readProject(client, selection, signal, authorized);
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
        if (frame.type === "projects") authorized = undefined;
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
