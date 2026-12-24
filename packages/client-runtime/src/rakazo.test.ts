import { expect, it } from "vite-plus/test";
import {
  acceptChange,
  approvePlan,
  askBot,
  currentEvidence,
  effortFor,
  EFFORTS,
  importRepository,
  rakazoClient,
  readAccount,
  readProject as readRakazoProject,
  savesPick,
  setTaskModel,
  showList,
  t3CodeModels,
  taskGroup,
  watchProject,
  withdrawTask,
  workspaceBots,
  workspaceSignals,
  type BrokenComputers,
  type PlanApproval,
  type RakazoState,
  type WorkspaceBot,
} from "./rakazo.ts";
import { chatItems, formValues, joinChat, withOlderPage } from "./rakazoChat.ts";
import { askModel, nextTurnShown } from "./rakazoModels.ts";

const announcement = ["capabilities", "deploymentModel", "preferences"].map((type) => ({ type }));

/** What a task detail carries besides the row, for a task nothing is blocking. */
const detailFields = {
  spaceId: "home",
  threadId: "thread",
  baseRef: "main",
  interruptionReason: null,
  version: 1,
  modelProvider: null,
  modelId: null,
  thinkingLevel: null,
  effectiveModel: { provider: null, modelId: null },
  reconciliation: { driftDetected: false, interrupted: false },
  grants: [],
};
const unaccepted = { changedFiles: [], acceptedRef: null, acceptedCommit: null, acceptedAt: null };
const acceptedChange = {
  id: "change",
  taskId: "task",
  workspaceGeneration: 2,
  sequence: 1,
  patchText: "",
  changedFiles: [],
  acceptedRef: "rakazo/fix-clock",
  acceptedCommit: "abc1234",
  acceptedAt: "2026-12-20T00:00:00Z",
};

it("keeps a previous pass off a repair and refuses a detail that raced the list", () => {
  const row = {
    id: "task",
    projectId: "project",
    title: "Repair",
    phase: "changed",
    hasAnswer: false,
    bot: { id: "bot", name: "Astra" },
    workspaceGeneration: 2,
    activeCandidateId: "repair",
    activePlanVersion: 1,
  };
  const receipt = {
    taskId: row.id,
    workspaceGeneration: 2,
    candidateId: "repair",
    checkName: "unit",
    commandSummary: "test",
    createdAt: "2026-01-01T00:00:00Z",
    status: "passed",
    output: "ok",
  };
  const detail = {
    ...row,
    ...detailFields,
    plans: [],
    activeCandidate: {
      id: "repair",
      taskId: row.id,
      workspaceGeneration: 2,
      sequence: 2,
      patchText: "patch",
      ...unaccepted,
    },
    checks: [
      { ...receipt, candidateId: "old" },
      { ...receipt, workspaceGeneration: 1 },
      { ...receipt, taskId: "other" },
    ],
  };
  expect(currentEvidence(row, detail)).toMatchObject({ kind: "current", checks: [] });
  expect(currentEvidence({ ...row, activeCandidateId: "next" }, detail)).toEqual({
    kind: "changed",
  });
  const failed = {
    ...receipt,
    createdAt: "2026-01-02T00:00:00Z",
    status: "failed",
    output: "failed",
  };
  expect(currentEvidence(row, { ...detail, checks: [failed, receipt] })).toMatchObject({
    kind: "current",
    checks: [failed],
  });
  expect(taskGroup("verified")).toBe("attention");
  expect(taskGroup("accepted")).toBe("closed");
  expect(taskGroup("branch_removed")).toBe("closed");
});

it("only shows the current plan on the same task and worktree before a patch exists", () => {
  const row = {
    id: "task",
    projectId: "project",
    title: "Time",
    phase: "plan_ready",
    hasAnswer: false,
    bot: { id: "bot", name: "Atlas" },
    workspaceGeneration: 2,
    activePlanVersion: 3,
    activeCandidateId: null,
  };
  const plan = {
    taskId: row.id,
    version: 3,
    workspaceGeneration: 2,
    status: "draft",
    summary: "Format minutes",
    planSteps: [{ id: "1", title: "Edit" }],
    writeScope: ["src/time.mjs"],
    namedChecks: ["patch-whitespace"],
  };
  const stale = [
    { ...plan, taskId: "other" },
    { ...plan, version: 2 },
    { ...plan, workspaceGeneration: 1 },
    { ...plan, status: "invalidated" },
  ];
  const detail = { ...row, ...detailFields, activeCandidate: null, checks: [], plans: stale };
  expect(currentEvidence(row, detail)).toEqual({
    kind: "empty",
    interruptionReason: null,
    hasAnswer: false,
    threadId: "thread",
    nextTurn: { version: 1, runs: { kind: "none" }, own: null },
    detail,
  });
  expect(currentEvidence(row, { ...detail, plans: [...stale, plan] })).toMatchObject({
    kind: "plan",
    plan,
  });
  expect(currentEvidence(row, { ...detail, activePlanVersion: 4 })).toEqual({ kind: "changed" });
});

it("keeps unassigned bots visible and separates current work from old errors", () => {
  const idle = {
    id: "1",
    name: "Atlas",
    status: "idle",
    runErrorId: null,
    preview: "chat content",
  };
  const bots = workspaceBots([
    idle,
    { ...idle, id: "2", status: "waiting_takeover" },
    { ...idle, id: "3", runErrorId: "previous" },
    { ...idle, id: "4", status: "leased", runErrorId: "previous" },
    { ...idle, id: "5", status: "new-state" },
  ]);
  expect(bots[0]).toEqual({ id: "1", name: "Atlas", state: "idle", archived: false, model: null });
  expect(bots.map((bot) => bot.state)).toEqual(["idle", "asking", "failed", "working", "unknown"]);
});

it("keeps the roster when Projects is disabled but never treats a lost session as an empty project", async () => {
  const read = (status: 401 | 403) => {
    const client = rakazoClient("http://127.0.0.1:5173", async (input) => {
      const path = new URL(input instanceof Request ? input.url : input).pathname;
      if (path === "/rpc/spaces/list") {
        return Response.json({
          json: {
            current: {
              id: "home",
              name: "Home",
              bots: [{ id: "bot", name: "Atlas", status: "idle", runErrorId: null }],
            },
            spaces: [{ id: "home", name: "Home" }],
          },
        });
      }
      if (
        path === "/rpc/devWorkspace/projects/list" ||
        path === "/rpc/devWorkspace/capabilities" ||
        path === "/rpc/models/credentials"
      ) {
        return Response.json(
          {
            json: {
              defined: false,
              code: status === 403 ? "FORBIDDEN" : "UNAUTHORIZED",
              status,
              message: "Access denied",
            },
          },
          { status },
        );
      }
      throw new Error("Unexpected read");
    });
    return readRakazoProject(client, { spaceId: "home" }, new AbortController().signal);
  };
  await expect(read(403)).resolves.toMatchObject({
    bots: [{ name: "Atlas" }],
    projectAccessDenied: true,
    projects: [],
    availableRepositories: [],
    tasks: [],
  });
  await expect(read(401)).rejects.toMatchObject({ status: 401 });
});

it("uses native authorization only on the local desktop relay and never includes cookies", async () => {
  const relay = "http://127.0.0.1:5733/__rakazo";
  const web = "http://127.0.0.1:5173";
  const browser: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    expect(request.url).toBe(relay + "/rpc/spaces/list");
    expect(request.headers.get("authorization")).toBe("Bearer example");
    expect(request.headers.get("x-rakazo-space-id")).toBe("work");
    expect(request.credentials).toBe("omit");
    expect(request.redirect).toBe("error");
    return Response.json({ json: {} });
  };
  await rakazoClient(web, browser, undefined, { url: relay, handle: "example" }).spaces.list(
    undefined,
    { context: { spaceId: "work" } },
  );
  expect(() =>
    rakazoClient(web, browser, undefined, {
      url: "https://example.org/__rakazo",
      handle: "example",
    }),
  ).toThrow();
});

it("names the account from a workspace that isn't paused, and nobody when none is left or it signed out", async () => {
  const read = (paused: ReadonlyArray<string>, signedIn = true) => {
    const client = rakazoClient("http://127.0.0.1:5173", async (input, init) => {
      const request = new Request(input, init);
      const listing = new URL(request.url).pathname === "/rpc/spaces/list";
      const spaceId = request.headers.get("x-rakazo-space-id") ?? "home";
      // Rakazo lists a paused workspace and refuses every other read in it.
      if (!signedIn || (!listing && paused.includes(spaceId))) {
        const status = signedIn ? 403 : 401;
        const code = signedIn ? "FORBIDDEN" : "UNAUTHORIZED";
        const refusal = { defined: false, code, status, message: "Access denied" };
        return Response.json({ json: refusal }, { status });
      }
      if (!listing) return Response.json({ json: { userId: "first" } });
      const spaces = ["home", "work"].map((id) => ({ id, name: id, paused: paused.includes(id) }));
      return Response.json({ json: { current: { id: spaceId, name: spaceId, bots: [] }, spaces } });
    });
    return readAccount(client, new AbortController().signal);
  };
  await expect(read([])).resolves.toBe("first");
  await expect(read(["home"])).resolves.toBe("first");
  await expect(read(["home", "work"])).resolves.toBe(null);
  await expect(read([], false)).resolves.toBe(null);
});

it("acts in one workspace per watch, from the first read to the stream, and switches cleanly", async () => {
  const workspaces = [
    { id: "home", name: "Personal" },
    { id: "work", name: "Personal" },
  ];
  const requests: Array<{ path: string; spaceId: string | null }> = [];
  const client = rakazoClient("http://127.0.0.1:5173", async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    // Without a chosen workspace the server opens the session's own.
    const spaceId = request.headers.get("x-rakazo-space-id");
    requests.push({ path, spaceId });
    const workspaceId = spaceId ?? "home";
    switch (path) {
      case "/rpc/spaces/list":
        return Response.json({
          json: {
            current: {
              id: workspaceId,
              name: "Personal",
              bots: [{ id: workspaceId + "-bot", name: "Atlas", status: "idle", runErrorId: null }],
            },
            spaces: workspaces,
          },
        });
      case "/rpc/devWorkspace/capabilities":
        return Response.json({ json: { authorizedRepositories: [] } });
      case "/rpc/devWorkspace/projects/list":
        return Response.json({
          json: [
            {
              id: workspaceId + "-project",
              spaceId: workspaceId,
              name: "App",
              repositoryKey: "app",
              defaultBaseRef: "main",
              defaultBaseCommit: "0123456789abcdef",
              archivedAt: null,
            },
          ],
        });
      case "/rpc/devWorkspace/tasks/list":
      case "/rpc/models/credentials":
        return Response.json({ json: [] });
      case "/rpc/notifications/subscribe":
        return new Response(
          new ReadableStream({
            start(stream) {
              for (const json of announcement)
                stream.enqueue(
                  new TextEncoder().encode(`event: message\ndata: ${JSON.stringify({ json })}\n\n`),
                );
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      default:
        throw new Error("Unexpected read " + path);
    }
  });
  const signals = workspaceSignals();
  async function watch(selection: { spaceId?: string }) {
    const ready = Promise.withResolvers<Extract<RakazoState, { kind: "ready" }>>();
    const published: RakazoState[] = [];
    const stop = watchProject(
      async () => ({ client, selection }),
      (state) => {
        published.push(state);
        if (state.kind === "ready") ready.resolve(state);
      },
      () => {},
      () => {},
      () => {},
      signals,
    );
    return { stop, published, data: (await ready.promise).data };
  }

  const home = await watch({});
  expect(home.data).toMatchObject({
    workspace: { id: "home", name: "Personal" },
    workspaces,
    bots: [{ id: "home-bot" }],
    project: { id: "home-project" },
  });
  expect(requests[0]).toEqual({ path: "/rpc/spaces/list", spaceId: null });
  expect(requests.slice(1).every((request) => request.spaceId === "home")).toBe(true);
  expect(requests.map((request) => request.path)).toContain("/rpc/notifications/subscribe");

  home.stop();
  const switchedAt = requests.length;
  const work = await watch({ spaceId: "work" });
  expect(work.data).toMatchObject({
    workspace: { id: "work" },
    bots: [{ id: "work-bot" }],
    project: { id: "work-project" },
  });
  const afterSwitch = requests.slice(switchedAt);
  expect(afterSwitch.map((request) => request.path)).toContain("/rpc/notifications/subscribe");
  expect(afterSwitch.every((request) => request.spaceId === "work")).toBe(true);
  expect(home.published.map((state) => state.kind)).toEqual(["ready"]);
  work.stop();
});

it("names the bots of each broken computer, keeps the last known answer when a read fails, and reads a burst of signals once", async () => {
  const answer = (json: unknown) => () => Response.json({ json });
  const unauthorized = { defined: false, code: "UNAUTHORIZED", status: 401, message: "" };
  const refuse = () => Response.json({ json: unauthorized }, { status: 401 });
  const broken = answer({ computerId: "shared", state: "error" });
  const statuses: Record<string, () => Response | Promise<Response>> = {
    chief: broken,
    unauthorized: refuse,
    malformed: answer({ state: null }),
    healthy: answer({ computerId: "own", state: "running" }),
    unnamed: answer({ state: "error" }),
    builder: broken,
    archived: broken,
  };
  let chiefReads = 0;
  const served = rakazoClient("http://127.0.0.1:5173", async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/rpc/spaces/list") {
      const bots = Object.keys(statuses).map((id) => ({
        id,
        name: id,
        status: "idle",
        runErrorId: null,
        archivedAt: id === "archived" ? "2026-12-20T00:00:00Z" : null,
      }));
      return Response.json({ json: { current: { id: "home", name: "Home", bots }, spaces: [] } });
    }
    if (path === "/rpc/devWorkspace/capabilities")
      return Response.json({ json: { authorizedRepositories: [] } });
    if (path !== "/rpc/computer/status") return Response.json({ json: [] });
    expect(request.headers.get("x-rakazo-space-id")).toBe("home");
    const { botId } = ((await request.json()) as { json: { botId: string } }).json;
    if (botId === "chief") chiefReads += 1;
    return statuses[botId]!();
  });

  const first = Promise.withResolvers<void>();
  const rereading = Promise.withResolvers<void>();
  const signalled = Promise.withResolvers<void>();
  const last = Promise.withResolvers<void>();
  async function* signals() {
    yield* announcement;
    await first.promise;
    statuses.chief = async () => {
      rereading.resolve();
      await signalled.promise;
      return Response.json({ json: { computerId: "shared", state: "booting" } });
    };
    statuses.builder = statuses.chief;
    statuses.unnamed = refuse;
    yield { type: "computerUpdates" };
    await rereading.promise;
    for (const type of ["computerUpdates", "runs", "roster", "computerUpdates"]) yield { type };
    signalled.resolve();
    await new Promise<never>(() => {});
  }
  const { me, spaces, devWorkspace, threads, models, computer } = served;
  const notifications = { subscribe: async () => signals() };
  const client = { me, spaces, devWorkspace, threads, models, computer, notifications };
  const letQueuedChecksStart = () =>
    readRakazoProject(served, { spaceId: "home" }, new AbortController().signal);
  const published: RakazoState[] = [];
  const shown: BrokenComputers[] = [];
  const stop = watchProject(
    async () => ({ client, selection: { spaceId: "home" } }),
    (state) => published.push(state),
    () => {},
    () => {},
    (computers) => {
      shown.push(computers);
      if (shown.length === 1) first.resolve();
      if (shown.length === 3) last.resolve();
    },
    workspaceSignals(),
  );
  await last.promise;
  await letQueuedChecksStart();
  stop();
  const unnamed = { id: "unnamed", bots: [{ id: "unnamed", name: "unnamed" }] };
  const shared = {
    id: "shared",
    bots: ["chief", "builder"].map((id) => ({ id, name: id })),
  };
  expect(shown).toEqual([
    { spaceId: "home", computers: [shared, unnamed] },
    { spaceId: "home", computers: [unnamed] },
    { spaceId: "home", computers: [unnamed] },
  ]);
  expect(chiefReads).toBe(3);
  expect(new Set(published.map((state) => state.kind))).toEqual(new Set(["ready"]));
});

const headCommit = "a".repeat(40);
const archivedBase = "c".repeat(40);

/** Rakazo's project rules: one project per repository and workspace, an archive restored at its saved base. */
function fakeRakazo({ honorsWorkspace = true } = {}) {
  const authorized = [
    {
      repositoryKey: "rakazo",
      displayName: "rakazo",
      defaultBaseRef: "projects/overview-at-scale",
    },
    { repositoryKey: "t3code", displayName: "t3code", defaultBaseRef: "rakazo/desktop-0.1.16" },
  ].map((repository) => ({ ...repository, defaultBaseCommit: headCommit, detectedChecks: [] }));
  const projects: Array<{
    id: string;
    spaceId: string;
    name: string;
    repositoryKey: string;
    defaultBaseRef: string;
    defaultBaseCommit: string;
    archivedAt: string | null;
  }> = [
    {
      id: "saved-t3code",
      spaceId: "home",
      name: "T3 fork",
      repositoryKey: "t3code",
      defaultBaseRef: "main",
      defaultBaseCommit: archivedBase,
      archivedAt: "2026-12-01T00:00:00.000Z",
    },
  ];
  const creates: Array<{ spaceId: string | null; input: unknown }> = [];
  const server = { revoked: new Set<string>(), loseNextReply: false };
  const client = rakazoClient("http://127.0.0.1:5173", async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    const requested = request.headers.get("x-rakazo-space-id");
    const spaceId = honorsWorkspace && requested ? requested : "home";
    const body = (await request.json().catch(() => ({}))) as {
      json?: { repositoryKey: string; name: string; defaultBaseRef: string };
    };
    switch (path) {
      case "/rpc/spaces/list":
        return Response.json({
          json: {
            current: {
              id: spaceId,
              name: "Personal",
              bots: [{ id: spaceId + "-chief", name: "Chief", status: "idle", runErrorId: null }],
            },
            spaces: [
              { id: "home", name: "Personal" },
              { id: "work", name: "Personal" },
            ],
          },
        });
      case "/rpc/devWorkspace/capabilities":
        return Response.json({
          json: {
            enabled: true,
            spaceAllowed: true,
            workspaceConfigured: true,
            authorizedRepositories: authorized.filter((r) => !server.revoked.has(r.repositoryKey)),
          },
        });
      case "/rpc/devWorkspace/projects/list":
        return Response.json({ json: projects.filter((p) => p.spaceId === spaceId) });
      case "/rpc/devWorkspace/projects/create": {
        creates.push({ spaceId: requested, input: body.json });
        const { repositoryKey = "", name = "", defaultBaseRef = "" } = body.json ?? {};
        const repository = authorized.find((r) => r.repositoryKey === repositoryKey);
        if (!repository || server.revoked.has(repositoryKey)) {
          return Response.json(
            { json: { defined: false, code: "FORBIDDEN", status: 403, message: "Not authorized" } },
            { status: 403 },
          );
        }
        let project = projects.find(
          (p) => p.spaceId === spaceId && p.repositoryKey === repositoryKey,
        );
        if (!project) {
          project = {
            id: spaceId + "-" + repositoryKey,
            spaceId,
            name,
            repositoryKey,
            defaultBaseRef,
            defaultBaseCommit: repository.defaultBaseCommit,
            archivedAt: null,
          };
          projects.push(project);
        }
        project.archivedAt = null;
        if (server.loseNextReply) {
          server.loseNextReply = false;
          throw new TypeError("Failed to fetch");
        }
        return Response.json({ json: project });
      }
      case "/rpc/devWorkspace/tasks/list":
      case "/rpc/models/credentials":
        return Response.json({ json: [] });
      default:
        throw new Error("Unexpected request " + path);
    }
  });
  const read = (spaceId: string) =>
    readRakazoProject(client, { spaceId }, new AbortController().signal);
  return { client, read, server, projects, creates };
}

it("offers each authorized repository until it is a project and retries an import without a second project", async () => {
  const rakazo = fakeRakazo();
  const arrival = await rakazo.read("home");
  expect(arrival.projects).toEqual([]);
  expect(arrival.availableRepositories).toEqual([
    {
      repositoryKey: "rakazo",
      name: "rakazo",
      defaultBaseRef: "projects/overview-at-scale",
      archived: null,
    },
    {
      repositoryKey: "t3code",
      name: "T3 fork",
      defaultBaseRef: "main",
      archived: { defaultBaseCommit: archivedBase, archivedAt: "2026-12-01T00:00:00.000Z" },
    },
  ]);
  expect(rakazo.creates).toEqual([]);

  const [fresh, archived] = arrival.availableRepositories;
  const signal = new AbortController().signal;
  rakazo.server.loseNextReply = true;
  await expect(importRepository(rakazo.client, "home", fresh!, signal)).rejects.toThrow();
  const retried = await importRepository(rakazo.client, "home", fresh!, signal);
  expect(retried).toMatchObject({
    kind: "saved",
    project: { id: "home-rakazo", defaultBaseCommit: headCommit },
  });
  expect(rakazo.projects.filter((p) => p.repositoryKey === "rakazo")).toHaveLength(1);
  expect(rakazo.creates).toEqual([
    {
      spaceId: "home",
      input: {
        repositoryKey: "rakazo",
        name: "rakazo",
        defaultBaseRef: "projects/overview-at-scale",
      },
    },
    {
      spaceId: "home",
      input: {
        repositoryKey: "rakazo",
        name: "rakazo",
        defaultBaseRef: "projects/overview-at-scale",
      },
    },
  ]);

  const restored = await importRepository(rakazo.client, "home", archived!, signal);
  expect(restored).toMatchObject({
    kind: "saved",
    project: { id: "saved-t3code", name: "T3 fork", defaultBaseCommit: archivedBase },
  });
  const after = await rakazo.read("home");
  expect(after.availableRepositories).toEqual([]);
  expect(after.projects.map((p) => p.id)).toEqual(["saved-t3code", "home-rakazo"]);

  rakazo.projects[0]!.archivedAt = "2026-12-02T00:00:00.000Z";
  await expect(importRepository(rakazo.client, "home", archived!, signal)).resolves.toEqual({
    kind: "changed",
  });
  expect(rakazo.creates).toHaveLength(3);
});

it("refuses a revoked repository and anything Rakazo answers for another workspace", async () => {
  const rakazo = fakeRakazo();
  const signal = new AbortController().signal;
  const offered = (await rakazo.read("work")).availableRepositories;
  expect(offered.map((r) => r.name)).toEqual(["rakazo", "t3code"]);
  const [fresh] = offered;
  rakazo.server.revoked.add("rakazo");
  await expect(importRepository(rakazo.client, "work", fresh!, signal)).resolves.toEqual({
    kind: "refused",
  });
  expect((await rakazo.read("work")).availableRepositories.map((r) => r.name)).toEqual(["t3code"]);

  // Both accounts call their workspace Personal, so only the id tells them apart.
  const ignoresWorkspace = fakeRakazo({ honorsWorkspace: false });
  await expect(ignoresWorkspace.read("work")).rejects.toThrow();
  const [other] = (await ignoresWorkspace.read("home")).availableRepositories;
  await expect(importRepository(ignoresWorkspace.client, "work", other!, signal)).rejects.toThrow();
});

const planRow = {
  id: "task",
  projectId: "project",
  title: "Fix the clock",
  phase: "plan_ready",
  hasAnswer: false,
  bot: { id: "chief", name: "Chief" },
  workspaceGeneration: 2,
  activePlanVersion: 3,
  activeCandidateId: null,
};
const draftPlan = {
  taskId: "task",
  version: 3,
  workspaceGeneration: 2,
  status: "draft",
  summary: "Round to minutes",
  planSteps: [{ id: "1", title: "Edit" }],
  writeScope: ["src/time.mjs"],
  namedChecks: ["unit"],
};

it("approves exactly the reviewed plan under Rakazo's keys and offers nothing once it moves on", () => {
  const detail = {
    ...planRow,
    ...detailFields,
    activeCandidate: null,
    checks: [],
    plans: [draftPlan],
  };
  const approvalOf = (changes: object, phase = planRow.phase) => {
    const evidence = currentEvidence({ ...planRow, phase }, { ...detail, phase, ...changes });
    return evidence.kind === "plan" ? evidence.approval : "no plan";
  };
  const grant = (operation: string, status: string) => ({
    planVersion: 3,
    workspaceGeneration: 2,
    operation,
    status,
    grantedAt: "2026-01-01T00:00:00Z",
  });
  expect(approvalOf({})).toEqual({
    taskId: "task",
    threadId: "thread",
    planVersion: 3,
    workspaceGeneration: 2,
    grants: [
      { operation: "workspace.write", operationKey: "approve:v3:g2:write" },
      { operation: "workspace.check", operationKey: "approve:v3:g2:check" },
    ],
    continueNonce: "continue:approve:v3:g2:write",
    besideQuestion: false,
  });
  // A grant made elsewhere is not made again; an invalidated one is made under a new key.
  const grants = [grant("workspace.write", "granted"), grant("workspace.check", "invalidated")];
  expect(approvalOf({ grants })).toMatchObject({
    grants: [{ operation: "workspace.check", operationKey: "approve:v3:g2:check:1" }],
  });
  const approved = { plans: [{ ...draftPlan, status: "approved" }] };
  expect(
    approvalOf({ ...approved, grants: [grant("workspace.write", "invalidated")] }),
  ).toMatchObject({ continueNonce: "continue:approve:v3:g2:write:1" });
  expect(approvalOf({ ...approved, grants })).toBeNull();
  expect(approvalOf({ reconciliation: { driftDetected: true, interrupted: false } })).toBeNull();
  expect(approvalOf({}, "working")).toBeNull();
  expect(approvalOf({}, "asking")).toBeNull();
  const beside = { planApprovableWhileAsking: true };
  expect(approvalOf(beside, "asking")).toMatchObject({ planVersion: 3, besideQuestion: true });
  expect(approvalOf({ ...beside, ...approved, grants }, "asking")).toBeNull();
});

it("offers to accept only a finished change with files, and names the branch once accepted", () => {
  const row = { ...planRow, phase: "verified", activeCandidateId: "change" };
  const candidate = {
    id: "change",
    taskId: "task",
    workspaceGeneration: 2,
    sequence: 1,
    patchText: "+ fix",
    ...unaccepted,
    changedFiles: [{ path: "src/time.mjs" }],
  };
  const evidenceOf = (phase: string, changes: object = {}, candidateChanges: object = {}) =>
    currentEvidence(
      { ...row, phase },
      {
        ...row,
        ...detailFields,
        phase,
        plans: [],
        checks: [],
        activeCandidate: { ...candidate, ...candidateChanges },
        ...changes,
      },
    );
  expect(evidenceOf("verified")).toMatchObject({
    accept: { taskId: "task", candidateId: "change" },
    accepted: null,
  });
  expect(evidenceOf("check_failed")).toMatchObject({ accept: { candidateId: "change" } });
  expect(evidenceOf("checking")).toMatchObject({ accept: null });
  expect(evidenceOf("verified", {}, { changedFiles: [] })).toMatchObject({ accept: null });
  // Rakazo calls a task stopped from a newer plan's approval until its run starts.
  const approved = {
    plans: [{ ...draftPlan, status: "approved" }],
    grants: [
      {
        planVersion: 3,
        workspaceGeneration: 2,
        operation: "workspace.write",
        status: "granted",
        grantedAt: "2026-01-01T00:00:00Z",
      },
    ],
  };
  expect(evidenceOf("stopped", approved, { planVersion: 2 })).toMatchObject({ accept: null });
  expect(evidenceOf("stopped", approved, { planVersion: 3 })).toMatchObject({
    accept: { candidateId: "change" },
  });
  expect(
    evidenceOf("verified", { reconciliation: { driftDetected: false, interrupted: true } }),
  ).toMatchObject({ accept: null });
  expect(
    evidenceOf(
      "accepted",
      {},
      {
        acceptedRef: "refs/heads/rakazo/fix-clock",
        acceptedCommit: "abc1234",
        acceptedAt: "2026-12-20",
      },
    ),
  ).toMatchObject({ accept: null, accepted: { branch: "rakazo/fix-clock", commit: "abc1234" } });
});

it("offers a T3 model only while T3 runs it and only the T3 Code connection serves its exact id", () => {
  const opus = "claudeAgent/claude-opus-5-5";
  // A second Claude instance runs the same slug under its own instance id.
  const workOpus = "claude_work/claude-opus-5-5";
  const live = {
    models: [
      { modelId: opus, label: "Claude Opus 5.5 · Claude", levels: EFFORTS },
      { modelId: workOpus, label: "Claude Opus 5.5 · Claude Work", levels: EFFORTS },
      { modelId: "codex/gpt-5.2", label: "GPT-5.2 · Codex", levels: EFFORTS },
      { modelId: "opencode/qwen3", label: "Qwen3 · OpenCode", levels: [] },
    ],
    instanceIds: ["claudeAgent", "claude_work", "codex", "opencode", "cursor"],
  };
  const connections = [
    {
      provider: "openai-compatible",
      label: "T3 Code",
      modelId: opus,
      // A bare slug and a model T3 no longer runs match nothing.
      enabledModelIds: [opus, workOpus, "opencode/qwen3", "claude-opus-5-5", "cursor/auto"],
    },
    // Rakazo picks the connection for a model id, so one served twice could run elsewhere.
    { provider: "openai-compatible", label: "Ollama", modelId: "opencode/qwen3" },
    { provider: "openai-compatible", label: "OpenRouter", modelId: "anthropic/claude-opus" },
    { provider: "anthropic", label: "T3 Code", modelId: "codex/gpt-5.2" },
  ];
  const chief = { provider: "openai-compatible", modelId: opus };
  // Rakazo can't ask these for an effort until its connection says they reason.
  const noEffort = { provider: "openai-compatible", levels: [], defaultLevel: null };
  const opusChoice = { ...noEffort, modelId: opus, label: "Claude Opus 5.5 · Claude" };
  expect(t3CodeModels(connections, live, chief)).toEqual({
    connected: true,
    models: [
      opusChoice,
      { ...noEffort, modelId: workOpus, label: "Claude Opus 5.5 · Claude Work" },
    ],
    botChoice: opusChoice,
    botDefault: null,
    notRunning: 2,
    shared: 1,
  });

  const offered = (botModel: { provider: string; modelId: string }) => {
    const { botChoice, botDefault } = t3CodeModels(connections, live, botModel);
    return { botChoice: botChoice?.modelId ?? null, botDefault: botDefault?.modelId ?? null };
  };
  // A model T3 would run is offered only while it is ready and unambiguous.
  for (const modelId of ["cursor/auto", "opencode/qwen3", "codex/gpt-5.2", "cursor/other"])
    expect(offered({ provider: "openai-compatible", modelId })).toEqual({
      botChoice: null,
      botDefault: null,
    });
  // A default that has nothing to do with T3 stays the bot's own.
  expect(offered({ provider: "openai-compatible", modelId: "anthropic/claude-opus" })).toEqual({
    botChoice: null,
    botDefault: "anthropic/claude-opus",
  });
  expect(offered({ provider: "anthropic", modelId: "claude-opus-4-5" })).toEqual({
    botChoice: null,
    botDefault: "claude-opus-4-5",
  });

  const caseChanged = [
    { provider: "openai-compatible", label: "T3 Code", modelId: "CODEX/gpt-5.2" },
  ];
  expect(t3CodeModels(caseChanged, live, null)).toMatchObject({ models: [], notRunning: 1 });
  expect(t3CodeModels(null, live, chief)).toEqual({
    connected: false,
    models: [],
    botChoice: null,
    botDefault: null,
    notRunning: 0,
    shared: 0,
  });
});

it("offers only the efforts T3's model and Rakazo's connection share, and carries one only where it exists", () => {
  const live = {
    models: [
      { modelId: "claudeAgent/opus", label: "Opus", levels: EFFORTS },
      { modelId: "codex/gpt", label: "GPT", levels: ["low", "medium", "high"] as const },
      { modelId: "claudeAgent/haiku", label: "Haiku", levels: [] },
      { modelId: "opencode/qwen", label: "Qwen", levels: ["low", "high"] as const },
    ],
    instanceIds: ["claudeAgent", "codex", "opencode"],
  };
  const connection = {
    provider: "openai-compatible",
    label: "T3 Code",
    enabledModelIds: live.models.map((model) => model.modelId),
    modelSettings: { "claudeAgent/opus": { reasoning: true, thinkingLevel: "xhigh" } },
    modelDefaults: {
      "claudeAgent/opus": { reasoning: false },
      "codex/gpt": { reasoning: true },
      "claudeAgent/haiku": { reasoning: true, thinkingLevel: "high" },
      "opencode/qwen": { reasoning: false },
    },
  };
  const efforts = (apiProtocol?: string) =>
    t3CodeModels([{ ...connection, ...(apiProtocol ? { apiProtocol } : {}) }], live, null).models;
  const [opus, gpt, haiku, qwen] = efforts();
  // The connection's own setting wins over its catalog and sets the default.
  expect(opus).toMatchObject({ levels: EFFORTS, defaultLevel: "xhigh" });
  expect(gpt).toMatchObject({ levels: ["low", "medium", "high"], defaultLevel: "medium" });
  expect(haiku).toMatchObject({ levels: [], defaultLevel: null });
  expect(qwen).toMatchObject({ levels: [], defaultLevel: null });
  // Anthropic Messages has no xhigh or max, so the saved xhigh is not promised there.
  expect(efforts("anthropic-messages")[0]).toMatchObject({
    levels: ["low", "medium", "high"],
    defaultLevel: "medium",
  });

  if (!opus || !gpt || !haiku) throw new Error("Expected three models");
  expect(effortFor(gpt, "high")).toBe("high");
  expect(effortFor(gpt, "max")).toBe("medium");
  expect(effortFor(opus, null)).toBe("xhigh");
  expect(effortFor(haiku, "high")).toBe(null);
});

it("names what a task's next turn runs on, from its own choice, its bot or a workspace's fixed model", () => {
  const row = { ...planRow, phase: "new" };
  const nextTurn = (saved: Record<string, unknown>) => {
    const evidence = currentEvidence(row, {
      ...row,
      ...detailFields,
      activeCandidate: null,
      checks: [],
      plans: [],
      ...saved,
    });
    if (evidence.kind !== "empty") throw new Error("Expected no plan");
    return evidence.nextTurn;
  };
  const sonnet = { provider: "openai-compatible", modelId: "claudeAgent/sonnet" };
  const bot = { ...sonnet, thinkingLevel: "low" };
  const own = {
    modelProvider: "openai-compatible",
    modelId: "claudeAgent/opus",
    thinkingLevel: "max",
  };
  const opus = { provider: "openai-compatible", modelId: "claudeAgent/opus" };
  const t3Offer = t3CodeModels(
    [{ provider: "openai-compatible", label: "T3 Code", enabledModelIds: [opus.modelId] }],
    {
      models: [{ modelId: opus.modelId, label: "Opus", levels: [] }],
      instanceIds: ["claudeAgent"],
    },
    bot,
  );
  const chief = {
    id: "bot",
    name: "Chief",
    state: "idle" as const,
    archived: false,
    model: bot,
    newTaskModel: null,
  };
  const shows = (turn: ReturnType<typeof nextTurn>, reportsModels = true) =>
    nextTurnShown({
      t3Offer,
      bot: chief,
      nextTurn: turn,
      own: turn.own,
      standingPick: null,
      reportsModels,
      unreachable: false,
    }).shown;

  const follows = nextTurn({ effectiveModel: sonnet });
  expect(shows(follows)).toEqual({ kind: "runs", model: bot });
  expect(savesPick(follows.own, { ...bot, followBot: true })).toBe(true);
  expect(savesPick(follows.own, { ...bot, followBot: false })).toBe(false);

  const pinned = nextTurn({ ...own, effectiveModel: opus });
  expect(shows(pinned)).toEqual({ kind: "runs", model: { ...opus, thinkingLevel: "max" } });
  expect(savesPick(pinned.own, { ...opus, thinkingLevel: "max", followBot: false })).toBe(true);
  expect(savesPick(pinned.own, { ...opus, thinkingLevel: "high", followBot: false })).toBe(false);

  // The workspace's model runs, so neither saved effort is claimed for it.
  const fixed = { provider: "anthropic", modelId: "claude-sonnet-4-5" };
  const locked = nextTurn({ ...own, effectiveModel: fixed });
  expect(shows(locked)).toEqual({ kind: "runs", model: { ...fixed, thinkingLevel: null } });

  const unnamed = { provider: null, modelId: null };
  const none = nextTurn({ ...own, effectiveModel: unnamed });
  expect(shows(none)).toEqual({ kind: "unavailable", model: none.own });
  const backup = { ...unnamed, unconfirmed: { ...sonnet, source: "member_default" } };
  expect(shows(nextTurn({ ...own, effectiveModel: backup }))).toEqual({
    kind: "unconfirmed",
    model: { ...sonnet, thinkingLevel: null },
  });
  const undecided = { ...unnamed, unconfirmed: unnamed };
  expect(shows(nextTurn({ effectiveModel: undecided }))).toEqual({
    kind: "unnamed",
    follows: "bot",
  });
  expect(shows(nextTurn({ ...own, effectiveModel: undecided }))).toEqual({
    kind: "unnamed",
    follows: "task",
  });

  // An older Rakazo checks nothing, so only there does T3 say that a model is off.
  expect(shows(follows, false)).toEqual({ kind: "unavailable", model: bot });
  expect(shows(none, false)).toBeNull();

  const asks = (newTaskModel: WorkspaceBot["newTaskModel"]) => {
    const { shown, sends, ready } = askModel(t3Offer, { ...chief, newTaskModel }, null);
    return { shown, sends, ready };
  };
  const left = { sends: null, ready: true };
  expect(asks({ kind: "runs", model: sonnet })).toEqual({
    ...left,
    shown: { kind: "runs", model: bot },
  });
  expect(asks({ kind: "unconfirmed", model: null })).toEqual({
    ...left,
    shown: { kind: "unnamed", follows: "bot" },
  });
  expect(asks(null)).toEqual({
    shown: { kind: "unavailable", model: bot },
    sends: null,
    ready: false,
  });
});

it("switches a task's next model with one write, and never one Rakazo dropped or another task's reply", async () => {
  const sent: Array<{ path: string; spaceId: string | null; input: unknown }> = [];
  const served = {
    enabledModelIds: ["claudeAgent/opus"],
    reply: {} as Record<string, unknown>,
    lose: false,
    refuse: null as { status: number; code: string; message: string } | null,
  };
  const client = rakazoClient("http://127.0.0.1:5173", async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/rpc/models/credentials")
      return Response.json({
        json: [
          {
            provider: "openai-compatible",
            label: "T3 Code",
            enabledModelIds: served.enabledModelIds,
            modelSettings: { "claudeAgent/opus": { reasoning: true, thinkingLevel: "xhigh" } },
          },
        ],
      });
    const body = (await request.json()) as { json: Record<string, unknown> };
    sent.push({ path, spaceId: request.headers.get("x-rakazo-space-id"), input: body.json });
    if (served.lose) throw new TypeError("Failed to fetch");
    if (served.refuse)
      return Response.json(
        { json: { defined: false, ...served.refuse } },
        { status: served.refuse.status },
      );
    return Response.json({
      json: {
        ...planRow,
        ...detailFields,
        ...body.json,
        id: body.json.taskId,
        version: 2,
        effectiveModel: { provider: body.json.modelProvider, modelId: body.json.modelId },
        activeCandidate: null,
        checks: [],
        plans: [],
        ...served.reply,
      },
    });
  });
  const live = {
    models: [
      { modelId: "claudeAgent/opus", label: "Opus", levels: ["low", "high", "xhigh"] as const },
    ],
    instanceIds: ["claudeAgent"],
  };
  const opus = {
    provider: "openai-compatible",
    modelId: "claudeAgent/opus",
    thinkingLevel: "xhigh",
    followBot: false,
  };
  const task = { spaceId: "home", taskId: "task" };
  const change = (pick: typeof opus) =>
    setTaskModel(client, task, pick, live, new AbortController().signal);

  await expect(change(opus)).resolves.toEqual({ kind: "saved", version: 2, substitute: null });
  // The one write names the model. Nothing sends a message or creates or changes anything else.
  expect(sent).toEqual([
    {
      path: "/rpc/devWorkspace/tasks/update",
      spaceId: "home",
      input: {
        taskId: "task",
        modelProvider: "openai-compatible",
        modelId: "claudeAgent/opus",
        thinkingLevel: "xhigh",
      },
    },
  ]);

  const fixed = { provider: "anthropic", modelId: "claude-sonnet-4-5" };
  served.reply = { effectiveModel: fixed };
  await expect(change(opus)).resolves.toMatchObject({ kind: "saved", substitute: fixed });
  for (const stale of [{ id: "other" }, { spaceId: "work" }, { modelId: "claudeAgent/haiku" }]) {
    served.reply = stale;
    await expect(change(opus)).rejects.toThrow("Rakazo saved a different model");
  }
  served.reply = { thinkingLevel: "low" };
  await expect(change(opus)).rejects.toThrow("Rakazo saved a different model");

  // Going back to the bot's own model clears all three.
  const bot = { provider: "anthropic", modelId: "claude-opus-4-5", thinkingLevel: null };
  served.reply = { effectiveModel: { provider: bot.provider, modelId: bot.modelId } };
  await expect(
    setTaskModel(client, task, { ...bot, followBot: true }, live, new AbortController().signal),
  ).resolves.toEqual({ kind: "saved", version: 2, substitute: null });
  expect(sent.at(-1)?.input).toEqual({
    taskId: "task",
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
  });

  served.reply = {};
  const writes = sent.length;
  // T3 has no max here, and then Rakazo turned the model off. Neither is worth a write.
  await expect(change({ ...opus, thinkingLevel: "max" })).resolves.toEqual({ kind: "unavailable" });
  served.enabledModelIds = ["claudeAgent/haiku"];
  await expect(change(opus)).resolves.toEqual({ kind: "unavailable" });
  expect(sent).toHaveLength(writes);

  served.enabledModelIds = ["claudeAgent/opus"];
  served.refuse = { status: 409, code: "CONFLICT", message: "The task is archived." };
  await expect(change(opus)).resolves.toEqual({
    kind: "rejected",
    message: "The task is archived.",
  });
  served.refuse = { status: 403, code: "FORBIDDEN", message: "Not authorized" };
  await expect(change(opus)).resolves.toEqual({ kind: "refused" });
  served.lose = true;
  await expect(change(opus)).rejects.toThrow();
});

it("reads only a selected task's own chat, keeps what it can when a read fails, and shows an answer Rakazo reports in any selection", async () => {
  const project = {
    id: "project",
    spaceId: "home",
    name: "App",
    repositoryKey: "app",
    defaultBaseRef: "main",
    defaultBaseCommit: "0123456789abcdef",
    archivedAt: null,
  };
  const row = { ...planRow, id: "task", phase: "new", bot: { id: "chief", name: "Chief" } };
  const chat = {
    spaceId: "home",
    threadId: "thread",
    botId: "chief",
    messages: [
      {
        id: "reply",
        seq: 0,
        role: "bot",
        createdAt: "2026-01-01T00:00:00Z",
        blocks: [{ kind: "text", text: "It drifts." }],
      },
    ],
    olderCursor: null,
    run: null,
    activeRuns: [],
  };
  type Fields = { phase?: string; hasAnswer?: boolean };
  const read = (
    answerChat: () => Response,
    listed: Fields = {},
    detailed: Fields | null = listed,
    failTask: () => Response | null | Promise<Response | null> = () => null,
  ) => {
    const chatReads: Array<{ spaceId: string | null; input: unknown }> = [];
    const client = rakazoClient("http://127.0.0.1:5173", async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      switch (path) {
        case "/rpc/spaces/list":
          return Response.json({
            json: { current: { id: "home", name: "Home", bots: [] }, spaces: [] },
          });
        case "/rpc/devWorkspace/projects/list":
          return Response.json({ json: [project] });
        case "/rpc/devWorkspace/capabilities":
          return Response.json({ json: { authorizedRepositories: [] } });
        case "/rpc/models/credentials":
          return Response.json({ json: [] });
        case "/rpc/devWorkspace/tasks/list":
          return Response.json({ json: [{ ...row, ...listed }] });
        case "/rpc/devWorkspace/tasks/get": {
          const failed = await failTask();
          if (failed) return failed;
          return Response.json({
            json: {
              ...row,
              ...detailFields,
              ...detailed,
              activeCandidate: null,
              checks: [],
              plans: [],
            },
          });
        }
        case "/rpc/threads/get":
          chatReads.push({
            spaceId: request.headers.get("x-rakazo-space-id"),
            input: ((await request.json()) as { json: unknown }).json,
          });
          return answerChat();
        default:
          throw new Error("Unexpected read " + path);
      }
    });
    const selection = {
      spaceId: "home",
      projectId: "project",
      ...(detailed && { taskId: "task" }),
    };
    return {
      client,
      selection,
      chatReads,
      data: readRakazoProject(client, selection, new AbortController().signal),
    };
  };
  const answered = read(() => Response.json({ json: chat }));
  await expect(answered.data).resolves.toMatchObject({
    task: { id: "task" },
    evidence: { kind: "empty" },
    chat: { threadId: "thread", messages: [{ id: "reply" }] },
  });
  expect(answered.chatReads).toEqual([{ spaceId: "home", input: { devTaskId: "task" } }]);
  const failed = read(() => new Response(null, { status: 500 }));
  await expect(failed.data).resolves.toMatchObject({
    task: { id: "task" },
    evidence: { kind: "empty" },
    chat: null,
  });
  for (const other of [{ spaceId: "work" }, { threadId: "other" }, { botId: "atlas" }])
    await expect(
      read(() => Response.json({ json: { ...chat, ...other } })).data,
    ).resolves.toMatchObject({ task: { id: "task" }, chat: null });

  const later = {
    id: "later",
    seq: 1,
    role: "user",
    createdAt: "2026-01-01T00:01:00Z",
    blocks: [{ kind: "text", text: "And the fix?" }],
  };
  const unanswered = { ...chat, messages: [...chat.messages, later] };
  const running = { ...chat, activeRuns: [{ id: "run", status: "running" }] };
  const waiting = { ...chat, activeRuns: [{ id: "run", status: "waiting_input" }] };
  const known = { hasAnswer: true };
  const none = { hasAnswer: false };
  const answerChat = () => Response.json({ json: chat });
  const failure = (code: string, status: number) =>
    Response.json({ json: { defined: false, code, message: "Failed" } }, { status });
  const failing = (answer: Response) => read(answerChat, known, known, () => answer).data;
  await expect(failing(failure("SERVICE_UNAVAILABLE", 503))).resolves.toMatchObject({
    project: { id: "project" },
    tasks: [{ id: "task", status: "answered" }],
    requestedId: "task",
    task: undefined,
    evidence: null,
    chat: null,
  });
  await expect(failing(failure("UNAUTHORIZED", 401))).rejects.toMatchObject({ status: 401 });
  await expect(failing(failure("FORBIDDEN", 403))).rejects.toMatchObject({ status: 403 });
  // oRPC loses the status of a body it can't parse, and this one says the session ended.
  const unreadable = { status: 401, headers: { "content-type": "application/json" } };
  await expect(failing(new Response("<h1>401</h1>", unreadable))).rejects.toThrow();

  const signalled = Promise.withResolvers<void>();
  const reread = Promise.withResolvers<void>();
  const restored = Promise.withResolvers<void>();
  const settled = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const moved = Promise.withResolvers<void>();
  const current: Fields = { ...known };
  let taskReads = 0;
  const served = read(answerChat, current, current, async () => {
    taskReads += 1;
    if (taskReads === 2) {
      await signalled.promise;
      return failure("SERVICE_UNAVAILABLE", 503);
    }
    if (taskReads === 3) {
      reread.resolve();
      await restored.promise;
    }
    if (taskReads === 4) {
      held.resolve();
      await new Promise<never>(() => {});
    }
    return null;
  });
  const earlier = await served.data;
  expect(earlier).toMatchObject({ project: { name: "App" }, evidence: { kind: "empty" } });
  project.name = "Renamed";
  async function* signals() {
    yield* announcement;
    yield { type: "projects" };
    signalled.resolve();
    await settled.promise;
    yield { type: "runs" };
    await held.promise;
    current.phase = "working";
    yield { type: "runs" };
    await new Promise<never>(() => {});
  }
  const { me, spaces, devWorkspace, threads, models, computer } = served.client;
  const notifications = { subscribe: async () => signals() };
  const client = { me, spaces, devWorkspace, threads, models, computer, notifications };
  let shown: RakazoState = { kind: "ready", data: earlier };
  const stop = watchProject(
    async () => ({ client, selection: served.selection }),
    (state) => {
      shown = state;
      settled.resolve();
    },
    (taskId) => {
      shown = withdrawTask(shown, taskId);
    },
    (list) => {
      if (list.tasks[0]?.phase !== "working") return;
      shown = showList(shown, list);
      moved.resolve();
    },
    () => {},
    workspaceSignals(),
  );
  await reread.promise;
  expect(shown).toEqual({
    kind: "ready",
    data: { ...earlier, task: undefined, evidence: null, chat: null },
  });
  restored.resolve();
  await settled.promise;
  expect(shown).toMatchObject({
    data: { project: { name: "Renamed" }, task: { id: "task" }, evidence: { kind: "empty" } },
  });
  expect(taskReads).toBe(3);

  await moved.promise;
  stop();
  expect(shown).toMatchObject({
    data: {
      tasks: [{ status: "working" }],
      task: { status: "answered" },
      chat: { messages: [{ id: "reply" }] },
      outdated: true,
    },
  });

  const cases: Array<[string, unknown, Fields, Fields | null, string]> = [
    ["unselected", chat, known, null, "answered"],
    ["unselected without an answer", chat, none, null, "new"],
    ["selected", chat, known, known, "answered"],
    ["selected before its chat caught up", unanswered, known, known, "answered"],
    ["selected with an answer that no longer counts", chat, none, none, "new"],
    ["answered between the two reads", chat, none, known, "answered"],
    ["asked again between the two reads", chat, known, none, "new"],
    ["moved on between the two reads", chat, known, { ...known, phase: "planning" }, "new"],
    ["running again", running, known, known, "working"],
    ["waiting for input", waiting, known, known, "asking"],
    ["planned and selected", chat, { ...known, phase: "plan_ready" }, known, "plan_ready"],
  ];
  for (const [name, thread, listed, detailed, status] of cases) {
    const { chatReads, data } = read(
      () => Response.json({ json: thread }),
      listed,
      detailed && { ...listed, ...detailed },
    );
    const { tasks, task } = await data;
    expect(tasks, name).toMatchObject([{ phase: listed.phase ?? "new", status }]);
    expect(task?.status, name).toBe(detailed ? status : undefined);
    expect(chatReads.length, name).toBe(detailed ? 1 : 0);
  }

  // The list says accepted either way. An older server doesn't say what became of the branch.
  const acceptedRow = { ...row, phase: "accepted", activeCandidateId: "change" };
  for (const [activeCandidate, status] of [
    [acceptedChange, "accepted"],
    [{ ...acceptedChange, acceptedRefState: "gone" }, "branch_removed"],
  ]) {
    const detail = { ...acceptedRow, ...detailFields, activeCandidate, checks: [], plans: [] };
    const { data } = read(answerChat, acceptedRow, acceptedRow, () =>
      Response.json({ json: detail }),
    );
    await expect(data).resolves.toMatchObject({ tasks: [{ status }], task: { status } });
  }
});

it("creates one task per request, approves and accepts in its workspace, and reports what Rakazo refused", async () => {
  const sent: Array<{ path: string; spaceId: string | null; input: Record<string, unknown> }> = [];
  const server = {
    tasks: new Map<string, string>(),
    loseNextReply: false,
    runs: null as { provider: string; modelId: string } | null,
    refuse: null as { status: number; code: string; message: string } | null,
    connections: [] as unknown[],
    branch: {} as { acceptedRefState?: string },
  };
  const detailOf = (id: string, input: Record<string, unknown>) => ({
    ...planRow,
    ...detailFields,
    id,
    projectId: input.projectId,
    bot: { id: input.botId, name: "Chief" },
    effectiveModel: server.runs ?? { provider: input.modelProvider, modelId: input.modelId },
    activeCandidate: null,
    checks: [],
    plans: [],
  });
  const client = rakazoClient("http://127.0.0.1:5173", async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    const body = (await request.json()) as { json: Record<string, unknown> };
    if (path !== "/rpc/models/credentials")
      sent.push({ path, spaceId: request.headers.get("x-rakazo-space-id"), input: body.json });
    if (server.refuse)
      return Response.json(
        { json: { defined: false, ...server.refuse } },
        { status: server.refuse.status },
      );
    switch (path) {
      case "/rpc/models/credentials":
        return Response.json({ json: server.connections });
      case "/rpc/devWorkspace/tasks/create": {
        const nonce = String(body.json.clientNonce);
        const id = server.tasks.get(nonce) ?? `task-${server.tasks.size + 1}`;
        server.tasks.set(nonce, id);
        if (server.loseNextReply) {
          server.loseNextReply = false;
          throw new TypeError("Failed to fetch");
        }
        return Response.json({ json: detailOf(id, body.json) });
      }
      case "/rpc/devWorkspace/plans/approve":
      case "/rpc/threads/send":
        return Response.json({ json: {} });
      case "/rpc/devWorkspace/candidates/accept":
        return Response.json({
          json: {
            ...detailOf("task", { projectId: "project", botId: "chief" }),
            phase: "accepted",
            activeCandidateId: body.json.candidateId,
            activeCandidate: {
              id: body.json.candidateId,
              taskId: "task",
              workspaceGeneration: 2,
              sequence: 1,
              patchText: "",
              ...unaccepted,
              acceptedRef: "rakazo/fix-clock",
              acceptedCommit: "abc1234",
              acceptedAt: "2026-12-20T00:00:00Z",
              ...server.branch,
            },
          },
        });
      default:
        throw new Error("Unexpected request " + path);
    }
  });
  const signal = new AbortController().signal;
  const ask = {
    spaceId: "home",
    projectId: "project",
    botId: "chief",
    prompt: "Fix the clock\n\nIt drifts by a minute.",
    model: {
      provider: "openai-compatible",
      modelId: "claude-opus-4-5",
      thinkingLevel: "high",
      followBot: true,
    },
  };
  const live = {
    models: [{ modelId: "claudeAgent/opus", label: "Opus", levels: ["high", "xhigh"] as const }],
    instanceIds: ["claudeAgent"],
  };

  server.loseNextReply = true;
  await expect(askBot(client, ask, "t3:first", live, signal)).rejects.toThrow();
  await expect(askBot(client, ask, "t3:first", live, signal)).resolves.toEqual({
    kind: "created",
    taskId: "task-1",
    substitute: null,
  });
  expect(server.tasks.size).toBe(1);
  expect(sent.at(-1)).toEqual({
    path: "/rpc/devWorkspace/tasks/create",
    spaceId: "home",
    input: {
      projectId: "project",
      botId: "chief",
      title: "Fix the clock",
      initialPrompt: "Fix the clock\n\nIt drifts by a minute.",
      modelProvider: "openai-compatible",
      modelId: "claude-opus-4-5",
      thinkingLevel: "high",
      clientNonce: "t3:first",
    },
  });
  server.runs = { provider: "anthropic", modelId: "claude-sonnet-4-5" };
  await expect(askBot(client, ask, "t3:second", live, signal)).resolves.toMatchObject({
    substitute: server.runs,
  });
  await expect(
    askBot(client, { ...ask, model: null }, "t3:default", live, signal),
  ).resolves.toMatchObject({ kind: "created", substitute: null });
  expect(sent.at(-1)?.input).toEqual({
    projectId: "project",
    botId: "chief",
    title: "Fix the clock",
    initialPrompt: "Fix the clock\n\nIt drifts by a minute.",
    clientNonce: "t3:default",
  });

  // Rakazo turned a T3 model off since the page read its connection, so nothing is created.
  const onT3 = {
    ...ask,
    model: { ...ask.model, modelId: "claudeAgent/opus", thinkingLevel: "xhigh", followBot: false },
  };
  const created = sent.length;
  await expect(askBot(client, onT3, "t3:stale", live, signal)).resolves.toEqual({
    kind: "unavailable",
  });
  expect(sent).toHaveLength(created);
  server.connections = [
    {
      provider: "openai-compatible",
      label: "T3 Code",
      enabledModelIds: ["claudeAgent/opus"],
      modelSettings: { "claudeAgent/opus": { reasoning: true, thinkingLevel: "xhigh" } },
    },
  ];
  await expect(askBot(client, onT3, "t3:stale", live, signal)).resolves.toMatchObject({
    kind: "created",
  });

  const approval: PlanApproval = {
    taskId: "task",
    threadId: "thread",
    planVersion: 3,
    workspaceGeneration: 2,
    grants: [
      { operation: "workspace.write", operationKey: "approve:v3:g2:write" },
      { operation: "workspace.check", operationKey: "approve:v3:g2:check" },
    ],
    continueNonce: "continue:approve:v3:g2:write",
    promptSeq: 1,
    besideQuestion: false,
  };
  const approvedFrom = sent.length;
  await expect(approvePlan(client, "work", approval, signal)).resolves.toEqual({
    kind: "approved",
  });
  expect(sent.slice(approvedFrom)).toEqual([
    {
      path: "/rpc/devWorkspace/plans/approve",
      spaceId: "work",
      input: {
        taskId: "task",
        planVersion: 3,
        workspaceGeneration: 2,
        operation: "workspace.write",
        operationKey: "approve:v3:g2:write",
      },
    },
    {
      path: "/rpc/devWorkspace/plans/approve",
      spaceId: "work",
      input: {
        taskId: "task",
        planVersion: 3,
        workspaceGeneration: 2,
        operation: "workspace.check",
        operationKey: "approve:v3:g2:check",
      },
    },
    {
      path: "/rpc/threads/send",
      spaceId: "work",
      input: {
        devTaskId: "task",
        expectedThreadId: "thread",
        text: "Plan v3 is approved. Continue implementing the approved plan.",
        clientNonce: "continue:approve:v3:g2:write",
      },
    },
  ]);

  const target = { taskId: "task", candidateId: "change" };
  const resetTask = detailOf("task", { projectId: "project", botId: "chief" });
  const acceptedBeforeReset = { ...acceptedChange, workspaceGeneration: 1 };
  const acceptWithReply = (reply: Response) => {
    const replacing = rakazoClient("http://127.0.0.1:5173", async () => reply);
    return acceptChange(replacing, "work", target, "accept:0", signal);
  };
  await expect(
    acceptWithReply(Response.json({ json: { ...resetTask, candidates: [acceptedBeforeReset] } })),
  ).resolves.toMatchObject({
    kind: "accepted",
    branch: "rakazo/fix-clock",
  });
  await expect(acceptWithReply(Response.json({ json: resetTask }))).rejects.toThrow();
  await expect(acceptWithReply(new Response(null, { status: 403 }))).resolves.toEqual({
    kind: "refused",
  });
  await expect(acceptChange(client, "work", target, "accept:1", signal)).resolves.toEqual({
    kind: "accepted",
    branch: "rakazo/fix-clock",
    commit: "abc1234",
    branchGone: false,
  });
  expect(sent.at(-1)).toMatchObject({
    spaceId: "work",
    input: { taskId: "task", candidateId: "change", operationKey: "accept:1" },
  });
  server.branch = { acceptedRefState: "gone" };
  await expect(acceptChange(client, "work", target, "accept:1", signal)).resolves.toMatchObject({
    kind: "accepted",
    branchGone: true,
  });

  server.refuse = {
    status: 409,
    code: "CONFLICT",
    message: "Approval targets plan v3, but current plan is v4.",
  };
  await expect(approvePlan(client, "work", approval, signal)).resolves.toEqual({
    kind: "rejected",
    message: "Approval targets plan v3, but current plan is v4.",
  });
  server.refuse = { status: 403, code: "FORBIDDEN", message: "Not authorized" };
  await expect(askBot(client, ask, "t3:third", live, signal)).resolves.toEqual({ kind: "refused" });
  await expect(acceptChange(client, "work", target, "accept:2", signal)).resolves.toEqual({
    kind: "refused",
  });

  for (const [status, code] of [
    [408, "TIMEOUT"],
    [429, "TOO_MANY_REQUESTS"],
  ] as const) {
    server.refuse = { status, code, message: "Try later" };
    await expect(acceptChange(client, "work", target, "accept:3", signal)).rejects.toThrow(
      "Try later",
    );
  }
});

it("sends a time it can't read as typed, so Rakazo names the field it refuses", () => {
  const at = { name: "at", label: "At", type: "text", format: "date-time" } as const;
  const fields = [{ ...at, required: true, maxLength: 100 }];
  expect(formValues(fields, { at: "2026-13-01T09:30" })).toEqual({ at: "2026-13-01T09:30" });
});

it("shows one line for each approval that stands, wherever Rakazo's times put its go-ahead", () => {
  const at = (second: number) => `2026-01-01T00:00:0${second}Z`;
  const message = (seq: number, text: string, second: number) => ({
    id: `message-${seq}`,
    seq,
    role: "user",
    createdAt: at(second),
    blocks: [{ kind: "text", text }],
  });
  const goAhead = message(2, "Plan v1 is approved. Continue implementing the approved plan.", 2);
  const grant = (status: string, second: number) => ({
    planVersion: 1,
    status,
    grantedAt: at(second),
  });
  const linesOf = (messages: ReturnType<typeof message>[], approvals: ReturnType<typeof grant>[]) =>
    chatItems({
      threadId: "thread",
      messages: [message(1, "Fix it.", 1), ...messages, message(3, "Thanks.", 4)],
      olderCursor: null,
      run: null,
      approvals,
    }).map((item) => (item.kind === "said" ? item.text : item.kind));
  const oneLine = ["Fix it.", "approval", "Thanks."];
  expect(linesOf([goAhead], [grant("granted", 1)])).toEqual(oneLine);
  expect(linesOf([goAhead], [grant("granted", 2)])).toEqual(oneLine);
  expect(linesOf([goAhead], [grant("consumed", 3)])).toEqual(oneLine);
  expect(linesOf([goAhead], [grant("invalidated", 2)])).toEqual(oneLine);
  expect(linesOf([], [grant("invalidated", 2)])).toEqual(["Fix it.", "Thanks."]);
  expect(linesOf([], [grant("consumed", 3), grant("invalidated", 2)])).toEqual(oneLine);
});

it("keeps a page of messages for the newest read and each older page asked for, and loses none", () => {
  const messages = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => ({
      id: `message-${from + index}`,
      seq: from + index,
      role: "bot",
      createdAt: "2026-01-01T00:00:00Z",
      blocks: [],
    }));
  const latest = (to: number) => ({
    threadId: "thread",
    messages: messages(to - 99, to),
    olderCursor: to - 99,
    approvals: [],
    run: null,
  });
  const span = (chat: { messages: ReadonlyArray<{ seq: number }>; olderCursor: number | null }) => [
    chat.messages[0]?.seq,
    chat.messages.at(-1)?.seq,
    chat.messages.length,
    chat.olderCursor,
  ];
  const moved = joinChat(latest(300), latest(310), 1);
  expect(span(moved)).toEqual([211, 310, 100, 211]);
  // An older page is asked for, and a message arrives before it does.
  const asked = joinChat(moved, latest(311), 2);
  const older = withOlderPage(asked, 211, { messages: messages(111, 210), olderCursor: 111 });
  expect(span(older)).toEqual([111, 311, 201, 111]);
  expect(span(joinChat(older, latest(320), 2))).toEqual([121, 320, 200, 121]);
});
