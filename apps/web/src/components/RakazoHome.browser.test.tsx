import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { RakazoHome } from "./RakazoHome";

const origin = "http://127.0.0.1:5173";
const opus = "claudeAgent/claude-opus-5-5";
const t3Models = {
  models: [{ modelId: opus, label: "Claude Opus 5.5 · Claude" }],
  instanceIds: ["claudeAgent"],
};
const noT3Models = { models: [], instanceIds: [] };
const t3CodeConnection = {
  id: "connection",
  provider: "openai-compatible",
  label: "T3 Code",
  hasKey: true,
  isDefault: false,
  baseUrl: "http://127.0.0.1:8787/v1",
  modelId: opus,
  enabledModelIds: [opus],
};

type Write = { path: string; spaceId: string | null; input: Record<string, unknown> };
type ServedTask = {
  id: string;
  projectId: string;
  botId: string;
  phase: string;
  model: { provider: unknown; modelId: unknown };
};

/** One Rakazo task as Chief takes it from a plan to an accepted change. */
function taskDetail(task: ServedTask) {
  const accepted = task.phase === "accepted";
  const candidate =
    task.phase === "plan_ready" || task.phase === "new"
      ? null
      : {
          id: "change",
          taskId: task.id,
          workspaceGeneration: 1,
          sequence: 1,
          patchText: "+export const minutes = 1;\n",
          changedFiles: [{ path: "src/time.mjs" }],
          acceptedRef: accepted ? "rakazo/fix-clock" : null,
          acceptedCommit: accepted ? "abc1234def" : null,
          acceptedAt: accepted ? "2026-12-20T00:00:00.000Z" : null,
        };
  return {
    id: task.id,
    spaceId: "home",
    projectId: task.projectId,
    title: "Fix the clock",
    bot: { id: task.botId, name: "Chief" },
    phase: task.phase,
    workspaceGeneration: 1,
    activeCandidateId: candidate?.id ?? null,
    activePlanVersion: 1,
    threadId: "thread",
    interruptionReason: null,
    effectiveModel: { provider: task.model.provider, modelId: task.model.modelId },
    reconciliation: { driftDetected: false, interrupted: false },
    grants: [],
    plans:
      task.phase === "new"
        ? []
        : [
            {
              taskId: task.id,
              version: 1,
              workspaceGeneration: 1,
              status: task.phase === "plan_ready" ? "draft" : "approved",
              summary: "Round the clock to minutes",
              planSteps: [{ id: "1", title: "Edit time.mjs" }],
              writeScope: ["src/time.mjs"],
              namedChecks: [],
            },
          ],
    activeCandidate: candidate,
    checks: candidate
      ? [
          {
            candidateId: "change",
            taskId: task.id,
            workspaceGeneration: 1,
            checkName: "unit",
            commandSummary: "pnpm test",
            status: "passed",
            output: "1 passed",
            createdAt: "2026-12-20T00:00:00.000Z",
          },
        ]
      : [],
  };
}

/** Rakazo's API for two workspaces both named Personal, each with an idle Chief. */
function serveRakazo({
  projectIn = [] as string[],
  connections = [] as unknown[],
  askedPhase = "plan_ready",
} = {}) {
  const projects: Array<{ id: string; spaceId: string; repositoryKey: string }> = projectIn.map(
    (spaceId) => ({ id: spaceId + "-rakazo", spaceId, repositoryKey: "rakazo" }),
  );
  const creates: Array<string | null> = [];
  const createReply = Promise.withResolvers<void>();
  const taskReply = Promise.withResolvers<void>();
  const writes: Write[] = [];
  const chatReads: Write[] = [];
  let task: ServedTask | null = null;
  const authorized = [
    {
      repositoryKey: "rakazo",
      displayName: "rakazo",
      defaultBaseRef: "projects/overview-at-scale",
    },
    { repositoryKey: "t3code", displayName: "t3code", defaultBaseRef: "rakazo/desktop-0.1.16" },
  ];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const requested = request.headers.get("x-rakazo-space-id");
    const spaceId = requested ?? "home";
    const body = (await request.json().catch(() => ({}))) as { json?: Record<string, string> };
    const sent = body.json ?? {};
    if (/create|approve|send|accept/.test(request.url))
      writes.push({ path: new URL(request.url).pathname, spaceId: requested, input: sent });
    switch (new URL(request.url).pathname) {
      case "/rpc/spaces/list":
        return Response.json({
          json: {
            current: {
              id: spaceId,
              name: "Personal",
              bots: [
                {
                  id: spaceId + "-chief",
                  name: "Chief",
                  status: "idle",
                  runErrorId: null,
                  modelProvider: "openai-compatible",
                  modelId: opus,
                },
              ],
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
            authorizedRepositories: authorized.map((repository) => ({
              ...repository,
              defaultBaseCommit: "a".repeat(40),
              detectedChecks: [],
            })),
          },
        });
      case "/rpc/devWorkspace/projects/list":
        return Response.json({
          json: projects
            .filter((project) => project.spaceId === spaceId)
            .map((project) => ({
              ...project,
              name: project.repositoryKey,
              defaultBaseRef: "main",
              defaultBaseCommit: "1234567890abcdef",
              archivedAt: null,
            })),
        });
      case "/rpc/devWorkspace/projects/create": {
        creates.push(requested);
        await createReply.promise;
        const repositoryKey = body.json?.repositoryKey ?? "";
        let project = projects.find(
          (saved) => saved.spaceId === spaceId && saved.repositoryKey === repositoryKey,
        );
        if (!project) {
          project = { id: spaceId + "-" + repositoryKey, spaceId, repositoryKey };
          projects.push(project);
        }
        return Response.json({
          json: {
            ...project,
            name: repositoryKey,
            defaultBaseRef: "main",
            defaultBaseCommit: "1234567890abcdef",
            archivedAt: null,
          },
        });
      }
      case "/rpc/models/credentials":
        return Response.json({ json: connections });
      case "/rpc/devWorkspace/tasks/list":
        return Response.json({
          json: task && task.projectId === body.json?.projectId ? [taskDetail(task)] : [],
        });
      case "/rpc/devWorkspace/tasks/get":
        return Response.json({ json: task && taskDetail(task) });
      case "/rpc/devWorkspace/tasks/create":
        await taskReply.promise;
        task ??= {
          id: "task",
          projectId: sent.projectId ?? "",
          botId: sent.botId ?? "",
          phase: askedPhase,
          model: { provider: sent.modelProvider, modelId: sent.modelId },
        };
        return Response.json({ json: taskDetail(task) });
      case "/rpc/devWorkspace/plans/approve":
        return Response.json({ json: {} });
      case "/rpc/threads/get":
        chatReads.push({ path: "/rpc/threads/get", spaceId: requested, input: sent });
        // Chief answers in the task's chat and leaves no plan or patch.
        return Response.json({
          json: task && {
            spaceId,
            threadId: "thread",
            botId: task.botId,
            messages: [
              { seq: 1, role: "user", blocks: [{ kind: "text", text: "Why does it drift?" }] },
              {
                seq: 2,
                role: "bot",
                blocks: [
                  { kind: "steps", steps: [{ label: "Read skill", count: 1, outcomes: {} }] },
                  { kind: "text", text: "It rounds in <b>src/time.mjs</b>." },
                ],
              },
            ],
            run: null,
            activeRuns: [],
          },
        });
      case "/rpc/threads/send":
        // Chief finishes the approved plan and its check passes.
        if (task) task.phase = "verified";
        return Response.json({ json: {} });
      case "/rpc/devWorkspace/candidates/accept":
        if (task) task.phase = "accepted";
        return Response.json({ json: task && taskDetail(task) });
      case "/rpc/notifications/subscribe":
        return new Promise<Response>((_, reject) => {
          request.signal.addEventListener("abort", () => reject(request.signal.reason));
        });
      default:
        throw new Error("Unexpected request " + request.url);
    }
  });
  return {
    creates,
    writes,
    chatReads,
    releaseCreate: () => createReply.resolve(),
    releaseTask: () => taskReply.resolve(),
  };
}

it("imports a repository only after one confirmation and keeps the other on offer", async () => {
  const rakazo = serveRakazo();
  await using screen = await render(<RakazoHome origin={origin} t3Models={noT3Models} />);
  const importRakazo = screen.getByRole("button", { name: "Import… rakazo" });
  await expect.element(importRakazo).toBeVisible();
  await expect.element(screen.getByText("projects/overview-at-scale")).toBeVisible();
  await expect.element(screen.getByText("rakazo/desktop-0.1.16")).toBeVisible();
  await expect.element(screen.getByText("Chief")).toBeVisible();
  await expect.element(screen.getByText("No project available")).not.toBeInTheDocument();

  await importRakazo.click();
  const review = screen.getByRole("group", { name: "rakazo Personal" });
  await expect.element(review).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(review).not.toBeInTheDocument();
  await expect.element(importRakazo).toHaveFocus();

  await importRakazo.click();
  await screen.getByRole("button", { name: "Import project" }).click();
  // A second press while the first is in flight sends nothing.
  await screen.getByRole("button", { name: /Importing/ }).click({ force: true });
  rakazo.releaseCreate();
  await expect.element(screen.getByRole("combobox", { name: "Project" })).toHaveFocus();
  await expect.element(screen.getByText("1234567")).toBeVisible();
  await expect.element(importRakazo).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Import… t3code" })).toBeVisible();
  expect(rakazo.creates).toEqual(["home"]);
});

it("drops a reply for a workspace the person has left, even one with the same name", async () => {
  const rakazo = serveRakazo();
  await using screen = await render(<RakazoHome origin={origin} t3Models={noT3Models} />);
  await screen.getByRole("button", { name: "Import… t3code" }).click();
  await screen.getByRole("button", { name: "Import project" }).click();

  await screen.getByRole("button", { name: /Workspace/ }).click();
  await page.getByRole("menuitemradio", { name: "Personal" }).nth(1).click();
  await expect
    .element(screen.getByRole("button", { name: "Import project" }))
    .not.toBeInTheDocument();
  rakazo.releaseCreate();

  await expect.element(screen.getByRole("button", { name: "Import… t3code" })).toBeEnabled();
  await expect.element(screen.getByRole("combobox", { name: "Project" })).not.toBeInTheDocument();
  expect(rakazo.creates).toEqual(["home"]);
});

it("asks Chief once on a live T3 model, approves the reviewed plan and accepts the checked change", async () => {
  const rakazo = serveRakazo({ projectIn: ["home"], connections: [t3CodeConnection] });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await expect.element(prompt).toBeVisible();
  await expect
    .element(screen.getByRole("combobox", { name: "Model" }))
    .toHaveTextContent("Claude Opus 5.5 · Claude");
  const ask = screen.getByRole("button", { name: "Ask Chief" });
  // An empty prompt sends nothing.
  await ask.click({ force: true });

  await prompt.fill("Fix the clock\n\nIt drifts by a minute.");
  await ask.click();
  await screen.getByRole("button", { name: /Asking/ }).click({ force: true });
  rakazo.releaseTask();
  await expect.element(screen.getByRole("heading", { name: "Fix the clock" })).toBeVisible();
  await expect.element(prompt).toHaveValue("");
  await expect.element(screen.getByText("src/time.mjs")).toBeVisible();

  await screen.getByRole("button", { name: "Approve plan v1" }).click();
  await expect.element(screen.getByText("Remote CI unavailable")).toBeVisible();
  await expect.element(screen.getByText("1 passed")).toBeVisible();
  await screen.getByRole("button", { name: "Accept on new branch" }).click();
  await expect.element(screen.getByText("rakazo/fix-clock")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Accept on new branch" }))
    .not.toBeInTheDocument();

  expect(rakazo.writes.map(({ path, spaceId }) => [path, spaceId])).toEqual([
    ["/rpc/devWorkspace/tasks/create", "home"],
    ["/rpc/devWorkspace/plans/approve", "home"],
    ["/rpc/threads/send", "home"],
    ["/rpc/devWorkspace/candidates/accept", "home"],
  ]);
  expect(rakazo.writes[0]?.input).toMatchObject({
    projectId: "home-rakazo",
    botId: "home-chief",
    title: "Fix the clock",
    modelProvider: "openai-compatible",
    modelId: opus,
  });
});

it("shows Chief's answer to a question that needs no change, read from that task's own chat", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    askedPhase: "new",
  });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("textbox", { name: "Ask Chief" }).fill("Why does the clock drift?");
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  rakazo.releaseTask();
  await expect.element(screen.getByText("It rounds in <b>src/time.mjs</b>.")).toBeVisible();
  await expect.element(screen.getByText("Answered").first()).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: /Needs you/ })).not.toBeInTheDocument();
  await expect.element(screen.getByText("No patch yet")).not.toBeInTheDocument();
  expect(rakazo.chatReads.at(-1)).toEqual({
    path: "/rpc/threads/get",
    spaceId: "home",
    input: { devTaskId: "task" },
  });
});

it("keeps each project's draft to itself and says why no T3 model is offered", async () => {
  const rakazo = serveRakazo({ projectIn: ["home", "work"] });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await expect.element(screen.getByText(/Add a model connection named/)).toBeVisible();
  await expect.element(screen.getByRole("combobox", { name: "Model" })).not.toBeInTheDocument();
  await prompt.fill("Only for home");
  await screen.getByRole("button", { name: "Ask Chief" }).click({ force: true });

  await screen.getByRole("button", { name: /Workspace/ }).click();
  await page.getByRole("menuitemradio", { name: "Personal" }).nth(1).click();
  await expect.element(screen.getByRole("combobox", { name: "Project" })).toBeVisible();
  await expect.element(prompt).toHaveValue("");
  await screen.getByRole("button", { name: /Workspace/ }).click();
  await page.getByRole("menuitemradio", { name: "Personal" }).nth(0).click();
  await expect.element(prompt).toHaveValue("Only for home");
  expect(rakazo.writes).toEqual([]);
});
