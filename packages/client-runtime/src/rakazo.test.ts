import { expect, it } from "vite-plus/test";
import {
  currentEvidence,
  importRepository,
  rakazoClient,
  readProject as readRakazoProject,
  taskGroup,
  watchProject,
  workspaceBots,
  type RakazoState,
} from "./rakazo.ts";

it("keeps a previous pass off a repair and refuses a detail that raced the list", () => {
  const row = {
    id: "task",
    projectId: "project",
    title: "Repair",
    phase: "changed",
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
    plans: [],
    activeCandidate: {
      id: "repair",
      taskId: row.id,
      workspaceGeneration: 2,
      sequence: 2,
      patchText: "patch",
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
  expect(taskGroup({ ...row, phase: "verified" })).toBe("attention");
  expect(taskGroup({ ...row, phase: "accepted" })).toBe("closed");
});

it("only shows the current plan on the same task and worktree before a patch exists", () => {
  const row = {
    id: "task",
    projectId: "project",
    title: "Time",
    phase: "plan_ready",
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
  const detail = { ...row, activeCandidate: null, checks: [], plans: stale };
  expect(currentEvidence(row, detail)).toEqual({ kind: "empty" });
  expect(currentEvidence(row, { ...detail, plans: [...stale, plan] })).toEqual({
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
  expect(bots[0]).toEqual({ id: "1", name: "Atlas", state: "idle" });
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
      if (path === "/rpc/devWorkspace/projects/list" || path === "/rpc/devWorkspace/capabilities") {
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
  await rakazoClient(web, browser, undefined, { url: relay, token: "example" }).spaces.list(
    undefined,
    { context: { spaceId: "work" } },
  );
  expect(() =>
    rakazoClient(web, browser, undefined, {
      url: "https://example.org/__rakazo",
      token: "example",
    }),
  ).toThrow();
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
        return Response.json({ json: [] });
      case "/rpc/notifications/subscribe":
        return new Promise((_, reject) => {
          request.signal.addEventListener("abort", () => reject(request.signal.reason));
        });
      default:
        throw new Error("Unexpected read " + path);
    }
  });
  async function watch(selection: { spaceId?: string }) {
    const ready = Promise.withResolvers<Extract<RakazoState, { kind: "ready" }>>();
    const published: RakazoState[] = [];
    const stop = watchProject(client, selection, (state) => {
      published.push(state);
      if (state.kind === "ready") ready.resolve(state);
    });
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
      archived: { defaultBaseCommit: archivedBase },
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
