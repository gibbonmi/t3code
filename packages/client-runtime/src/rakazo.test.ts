import { expect, it } from "vite-plus/test";
import {
  currentEvidence,
  rakazoClient,
  readProject as readRakazoProject,
  taskGroup,
  workspaceBots,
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
      if (path === "/rpc/bots/list") {
        return Response.json({
          json: [{ id: "bot", name: "Atlas", status: "idle", runErrorId: null }],
        });
      }
      if (path === "/rpc/devWorkspace/projects/list") {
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
    return readRakazoProject(client, {}, new AbortController().signal);
  };
  await expect(read(403)).resolves.toMatchObject({
    bots: [{ name: "Atlas" }],
    projectAccessDenied: true,
    projects: [],
    tasks: [],
  });
  await expect(read(401)).rejects.toMatchObject({ status: 401 });
});

it("uses native authorization only on the local desktop relay and never includes cookies", async () => {
  const relay = "http://127.0.0.1:5733/__rakazo";
  const web = "http://127.0.0.1:5173";
  const browser: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    expect(request.url).toBe(relay + "/rpc/bots/list");
    expect(request.headers.get("authorization")).toBe("Bearer example");
    expect(request.credentials).toBe("omit");
    expect(request.redirect).toBe("error");
    return Response.json({ json: [] });
  };
  await rakazoClient(web, browser, undefined, { url: relay, token: "example" }).bots.list();
  expect(() =>
    rakazoClient(web, browser, undefined, {
      url: "https://example.org/__rakazo",
      token: "example",
    }),
  ).toThrow();
});
