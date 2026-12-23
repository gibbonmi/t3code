import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { createWorkspaceFocusController } from "../lib/workspaceFocus";
import { liveT3Models } from "./RakazoAsk.logic";
import { RakazoHome } from "./RakazoHome";
import { forgetVisit } from "./RakazoVisit";

const origin = "http://127.0.0.1:5173";
const opus = "claudeAgent/claude-opus-5-5";
const gpt = "codex/gpt-5.5";

function t3Provider(
  driver: string,
  slug: string,
  name: string,
  levels: ReadonlyArray<{ id: string; label: string }>,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-20T00:00:00.000Z",
    models: [
      {
        slug,
        name,
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            { id: "effort", label: "Reasoning", type: "select", options: [...levels] },
          ],
        },
      },
    ],
    slashCommands: [],
    skills: [],
  };
}
const levels = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];
const t3Models = liveT3Models(
  [
    t3Provider("claudeAgent", "claude-opus-5-5", "Claude Opus 5.5", [
      ...levels,
      { id: "xhigh", label: "Extra High" },
      { id: "max", label: "Max" },
    ]),
    t3Provider("codex", "gpt-5.5", "GPT-5.5", levels),
  ],
  DEFAULT_UNIFIED_SETTINGS,
  null,
);
const noT3Models = liveT3Models([], DEFAULT_UNIFIED_SETTINGS, null);
const t3CodeConnection = {
  id: "connection",
  provider: "openai-compatible",
  label: "T3 Code",
  hasKey: true,
  isDefault: false,
  baseUrl: "http://127.0.0.1:8787/v1",
  modelId: opus,
  enabledModelIds: [opus, gpt],
  modelSettings: { [opus]: { reasoning: true, thinkingLevel: "xhigh" } },
  modelDefaults: { [gpt]: { reasoning: true } },
};

type Write = { path: string; spaceId: string | null; input: Record<string, unknown> };
type ServedProject = {
  id: string;
  spaceId: string;
  repositoryKey: string;
  archivedAt?: string | null;
};
type ServedTask = {
  id: string;
  title: string;
  projectId: string;
  botId: string;
  phase: string;
  hasAnswer?: boolean;
  planVersion?: number;
  promptedAgain?: boolean;
  version: number;
  botModel: { provider: string; modelId: string };
  model: { provider: unknown; modelId: unknown; thinkingLevel: unknown };
  failure?: { code: string; status: number; message: string } | "cut" | null | undefined;
  change?: { id: string; sequence: number };
};

function savedTask(id: string, title: string, phase: string, hasAnswer: boolean): ServedTask {
  return {
    id,
    title,
    projectId: "home-rakazo",
    botId: "home-chief",
    phase,
    hasAnswer,
    version: 1,
    botModel: { provider: "openai-compatible", modelId: opus },
    model: { provider: null, modelId: null, thinkingLevel: null },
  };
}

/** One Rakazo task as Chief takes it from a plan to an accepted change. */
function taskDetail(task: ServedTask) {
  const accepted = task.phase === "accepted";
  const planVersion = task.planVersion ?? 1;
  const candidate = ["plan_ready", "new", "asking", "stopped"].includes(task.phase)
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
        ...task.change,
      };
  return {
    id: task.id,
    spaceId: "home",
    projectId: task.projectId,
    title: task.title,
    bot: { id: task.botId, name: "Chief" },
    phase: task.phase,
    hasAnswer: task.hasAnswer ?? task.phase === "new",
    workspaceGeneration: 1,
    activeCandidateId: candidate?.id ?? null,
    activePlanVersion: planVersion,
    threadId: "thread",
    interruptionReason: null,
    version: task.version,
    modelProvider: task.model.provider,
    modelId: task.model.modelId,
    thinkingLevel: task.model.thinkingLevel,
    effectiveModel: {
      provider: task.model.provider ?? task.botModel.provider,
      modelId: task.model.modelId ?? task.botModel.modelId,
    },
    reconciliation: { driftDetected: false, interrupted: false },
    grants: [],
    plans:
      task.phase === "new"
        ? []
        : [
            {
              taskId: task.id,
              version: planVersion,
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

const branchRefusal =
  'Branch "rakazo/fix-clock" is in the way, so nothing was accepted. Rename it, then accept again.';

function unanswered(request: Request) {
  return new Promise<Response>((_, reject) => {
    request.signal.addEventListener("abort", () => reject(request.signal.reason));
  });
}

/** Rakazo's API for two workspaces both named Personal, each with an idle Chief. */
function serveRakazo({
  projectIn = [] as string[],
  connections = [] as unknown[],
  askedPhase = "plan_ready",
  savedTasks = [] as ServedTask[],
  botModel = { provider: "openai-compatible", modelId: opus },
  extraBot = false,
} = {}) {
  // Drafts and picks outlive the page on purpose, so each case starts as a fresh sign-in does.
  forgetVisit();
  const projects = projectIn.map((spaceId): ServedProject => ({
    id: spaceId + "-rakazo",
    spaceId,
    repositoryKey: "rakazo",
  }));
  const bots = ["Chief", "Builder"];
  const botStatus: Record<string, string> = {};
  const computer = { state: "running", answers: true };
  let signals: ReadableStreamDefaultController<Uint8Array> | null = null;
  // Whose cookies the browser holds, if anyone's.
  const signedIn = { as: "first" as string | null, next: null as string | null };
  const creates: Array<string | null> = [];
  const createReply = Promise.withResolvers<void>();
  const taskReply = Promise.withResolvers<void>();
  const updates = { hold: null as Promise<void> | null, lose: false };
  const approvals = { lose: false };
  const access = {
    readOnly: false,
    refusedSpaces: [] as string[],
    unreadableProjects: [] as string[],
  };
  const imports = {
    end: "saved" as "saved" | "lost" | { code: string; status: number; message: string },
  };
  // How each ask ends once Rakazo has saved its task.
  const asks = {
    end: "created" as "created" | "lost" | { code: string; status: number; message: string },
  };
  const writes: Write[] = [];
  const requests: Array<{
    path: string;
    spaceId: string | null;
    expected: string | null;
    as: string | null;
  }> = [];
  const chatReads: Write[] = [];
  // Rakazo saves an accept's key before it looks at the branch, so a repeat only returns the task.
  const accepts = { keys: new Set<string | undefined>(), branchInTheWay: false, lose: false };
  let task: ServedTask | null = null;
  const findTask = (id: string | undefined) =>
    [...savedTasks, task].find((served) => served?.id === id) ?? null;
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
    const { origin: serverOrigin, pathname: path } = new URL(request.url);
    // T3's own server shares this fetch and is out of reach here. Any other call must be Rakazo's.
    if (serverOrigin === window.location.origin) throw new TypeError("Failed to fetch");
    const requested = request.headers.get("x-rakazo-space-id");
    const spaceId = requested ?? "home";
    const body = (await request.json().catch(() => ({}))) as { json?: Record<string, string> };
    const sent = body.json ?? {};
    const expected = request.headers.get("x-rakazo-expected-user-id");
    requests.push({ path, spaceId: requested, expected, as: signedIn.as });
    if (signedIn.as === null || (expected !== null && expected !== signedIn.as))
      return Response.json(
        { json: { defined: false, code: "UNAUTHORIZED", status: 401, message: "Unauthorized" } },
        { status: 401 },
      );
    if (access.refusedSpaces.includes(spaceId))
      return Response.json(
        { json: { defined: false, code: "FORBIDDEN", status: 403, message: "Not a member" } },
        { status: 403 },
      );
    if (/create|update|approve|send|accept/.test(request.url)) {
      writes.push({ path, spaceId: requested, input: sent });
      if (access.readOnly)
        return Response.json(
          { json: { defined: false, code: "FORBIDDEN", status: 403, message: "Forbidden" } },
          { status: 403 },
        );
    }
    switch (path) {
      case "/rpc/me": {
        const reply = Response.json({ json: { userId: signedIn.as } });
        signedIn.as = signedIn.next ?? signedIn.as;
        signedIn.next = null;
        return reply;
      }
      case "/rpc/spaces/list":
        return Response.json({
          json: {
            current: {
              id: spaceId,
              name: "Personal",
              bots: bots.slice(0, extraBot ? 2 : 1).map((name) => ({
                id: spaceId + "-" + name.toLowerCase(),
                name,
                status: botStatus[name] ?? "idle",
                runErrorId: null,
                modelProvider: botModel.provider,
                modelId: botModel.modelId,
              })),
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
              archivedAt: project.archivedAt ?? null,
            })),
        });
      case "/rpc/devWorkspace/projects/create": {
        creates.push(requested);
        await createReply.promise;
        if (typeof imports.end === "object")
          return Response.json(
            { json: { defined: false, ...imports.end } },
            { status: imports.end.status },
          );
        const repositoryKey = body.json?.repositoryKey ?? "";
        let project = projects.find(
          (saved) => saved.spaceId === spaceId && saved.repositoryKey === repositoryKey,
        );
        if (!project) {
          project = { id: spaceId + "-" + repositoryKey, spaceId, repositoryKey };
          projects.push(project);
        }
        project.archivedAt = null;
        if (imports.end === "lost") throw new TypeError("Failed to fetch");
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
        if (access.unreadableProjects.includes(sent.projectId ?? ""))
          return Response.json(
            { json: { defined: false, code: "SERVICE_UNAVAILABLE", status: 503, message: "" } },
            { status: 503 },
          );
        return Response.json({
          json: [...savedTasks, ...(task ? [task] : [])]
            .filter((served) => served.projectId === sent.projectId)
            .map(taskDetail),
        });
      case "/rpc/devWorkspace/tasks/get": {
        const opened = findTask(sent.taskId);
        if (opened?.failure === null) return unanswered(request);
        if (opened?.failure === "cut") {
          const body = new ReadableStream({
            start: (reply) => reply.error(new TypeError("network error")),
          });
          return new Response(body, { headers: { "Content-Type": "application/json" } });
        }
        if (opened?.failure)
          return Response.json(
            { json: { defined: false, ...opened.failure } },
            { status: opened.failure.status },
          );
        return Response.json({ json: opened && taskDetail(opened) });
      }
      case "/rpc/devWorkspace/tasks/create":
        await taskReply.promise;
        task ??= {
          id: "task",
          title: "Fix the clock",
          projectId: sent.projectId ?? "",
          botId: sent.botId ?? "",
          phase: askedPhase,
          version: 1,
          botModel,
          model: {
            provider: sent.modelProvider,
            modelId: sent.modelId,
            thinkingLevel: sent.thinkingLevel,
          },
        };
        if (asks.end === "lost") throw new TypeError("Failed to fetch");
        if (asks.end !== "created")
          return Response.json(
            { json: { defined: false, ...asks.end } },
            { status: asks.end.status },
          );
        return Response.json({ json: taskDetail(task) });
      case "/rpc/devWorkspace/tasks/update":
        await updates.hold;
        if (updates.lose) throw new TypeError("Failed to fetch");
        if (task) {
          task.version += 1;
          task.model = {
            provider: sent.modelProvider,
            modelId: sent.modelId,
            thinkingLevel: sent.thinkingLevel,
          };
        }
        return Response.json({ json: task && taskDetail(task) });
      case "/rpc/devWorkspace/plans/approve":
        if (approvals.lose) throw new TypeError("Failed to fetch");
        return Response.json({ json: {} });
      case "/rpc/threads/get": {
        const chatTask = findTask(sent.devTaskId);
        chatReads.push({ path: "/rpc/threads/get", spaceId: requested, input: sent });
        // Chief answers in the task's chat and leaves no plan or patch.
        return Response.json({
          json: chatTask && {
            spaceId,
            threadId: "thread",
            botId: chatTask.botId,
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
              ...(chatTask.promptedAgain
                ? [{ seq: 3, role: "user", blocks: [{ kind: "text", text: "Carry on." }] }]
                : []),
            ],
            activeRuns: [],
          },
        });
      }
      case "/rpc/threads/send":
        // Chief finishes the approved plan and its check passes.
        if (task) task.phase = "verified";
        return Response.json({ json: {} });
      case "/rpc/devWorkspace/candidates/accept": {
        const repeated = accepts.keys.has(sent.operationKey);
        accepts.keys.add(sent.operationKey);
        if (task && !repeated && !accepts.branchInTheWay) task.phase = "accepted";
        if (accepts.lose) throw new TypeError("Failed to fetch");
        if (!repeated && accepts.branchInTheWay)
          return Response.json(
            { json: { defined: false, code: "CONFLICT", status: 409, message: branchRefusal } },
            { status: 409 },
          );
        return Response.json({ json: task && taskDetail(task) });
      }
      case "/rpc/computer/status":
        if (!computer.answers) return unanswered(request);
        return Response.json({ json: { computerId: spaceId, state: computer.state } });
      case "/rpc/notifications/subscribe":
        return new Response(
          new ReadableStream<Uint8Array>({
            start: (stream) => {
              signals = stream;
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      default:
        throw new Error("Unexpected request " + request.url);
    }
  });
  return {
    projects,
    bots,
    botStatus,
    computer,
    signal: (type: string) =>
      signals?.enqueue(
        new TextEncoder().encode(`event: message\ndata: ${JSON.stringify({ json: { type } })}\n\n`),
      ),
    accepts,
    offerChange: (id: string, sequence: number) => {
      if (task) Object.assign(task, { phase: "changed", change: { id, sequence } });
    },
    signedIn,
    requests,
    creates,
    writes,
    chatReads,
    imports,
    asks,
    updates,
    approvals,
    access,
    moveTask: (change: Partial<ServedTask>) => {
      if (task) Object.assign(task, change);
    },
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
  const project = screen.getByRole("combobox", { name: "Project" });
  await expect.element(project).toHaveFocus();
  await expect.element(screen.getByText("1234567")).toBeVisible();
  await expect.element(importRakazo).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Import… t3code" })).toBeVisible();

  window.dispatchEvent(new Event("offline"));
  await expect.element(screen.getByText(/Rakazo disconnected/)).toBeVisible();
  window.dispatchEvent(new Event("online"));
  await expect.element(project).toMatchTextContent("rakazo");
  await expect.element(project).not.toHaveFocus();
  expect(rakazo.creates).toEqual(["home"]);
});

it("names the bots of a broken computer until it is recovered, and never in another workspace", async () => {
  const rakazo = serveRakazo({ projectIn: ["home", "work"], extraBot: true });
  rakazo.computer.state = "error";
  rakazo.botStatus.Builder = "running";
  await using screen = await render(<RakazoHome origin={origin} t3Models={noT3Models} />);
  const notice = screen.getByText("The computer used by Chief and Builder isn't working.");
  const chief = screen.getByRole("link", { name: /^Chief/ });
  await expect.element(notice).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open in Rakazo" }))
    .toHaveAttribute("href", origin + "/app/home-chief");
  await expect.element(chief).toMatchTextContent("Computer not working");
  await expect
    .element(screen.getByRole("link", { name: /^Builder/ }))
    .toMatchTextContent("Working");

  rakazo.computer.state = "booting";
  rakazo.signal("computerUpdates");
  await expect.element(notice).not.toBeInTheDocument();
  await expect.element(chief).toMatchTextContent("Idle");

  rakazo.computer.state = "error";
  rakazo.signal("runs");
  await expect.element(notice).toBeVisible();
  rakazo.computer.answers = false;
  await screen.getByRole("button", { name: /Workspace/ }).click();
  await page.getByRole("menuitemradio", { name: "Personal" }).nth(1).click();
  await expect.element(chief).toHaveAttribute("href", origin + "/app/work-chief");
  await expect.element(chief).toMatchTextContent("Idle");
  await expect.element(screen.getByRole("textbox", { name: "Ask Chief" })).toBeVisible();
  expect(notice.query()).toBeNull();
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

  const archive = (archivedAt: string) => {
    for (const project of rakazo.projects) project.archivedAt = archivedAt;
  };
  const tryAgain = screen.getByRole("button", { name: "Try again" });
  const restore = screen.getByRole("button", { name: "Restore… t3code" });
  rakazo.imports.end = "lost";
  await screen.getByRole("button", { name: "Import… t3code" }).click();
  await screen.getByRole("button", { name: "Import project" }).click();
  await expect.element(tryAgain).toBeVisible();
  archive("2026-12-20T00:00:00.000Z");
  await tryAgain.click();
  await expect.element(restore).toBeVisible();

  await restore.click();
  await screen.getByRole("button", { name: "Restore project" }).click();
  await expect.element(tryAgain).toBeVisible();
  archive("2026-12-21T00:00:00.000Z");
  await screen.getByRole("button", { name: "Refresh" }).click();
  await expect.element(restore).toBeVisible();

  const message = 'Could not resolve Git base reference "main".';
  rakazo.imports.end = { code: "BAD_REQUEST", status: 400, message };
  await restore.click();
  await screen.getByRole("button", { name: "Restore project" }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent(message);
  await expect.element(screen.getByRole("button", { name: "Restore project" })).toBeVisible();
});

it("asks Chief once on a live T3 model, approves the reviewed plan and accepts the checked change", async () => {
  const rakazo = serveRakazo({ projectIn: ["home"], connections: [t3CodeConnection] });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await expect.element(prompt).toBeVisible();
  // Chief's own model, at the effort Rakazo's connection sets for it.
  await expect
    .element(
      screen.getByRole("button", { name: "Model for Chief: Claude Opus 5.5 · Claude, Extra High" }),
    )
    .toBeVisible();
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

  const refresh = screen.getByRole("button", { name: "Refresh" });
  const tryAgain = screen.getByRole("button", { name: "Try again" });
  const stopped = screen.getByText("Stopped").nth(1);
  rakazo.approvals.lose = true;
  await screen.getByRole("button", { name: "Approve plan v1" }).click();
  await expect.element(tryAgain).toBeVisible();
  rakazo.moveTask({ phase: "stopped" });
  await refresh.click();
  await expect.element(stopped).toBeVisible();
  await tryAgain.click();
  await expect.poll(() => rakazo.writes).toHaveLength(3);
  await expect.element(tryAgain).toBeVisible();
  // Rakazo would save a second go-ahead as the answer to the bot's question.
  rakazo.moveTask({ phase: "asking", promptedAgain: true, failure: null });
  await refresh.click();
  await expect.element(screen.getByText("Waiting for input").first()).toBeVisible();
  await expect.element(tryAgain).toHaveAttribute("aria-disabled", "true");
  await tryAgain.click({ force: true });
  rakazo.moveTask({ failure: undefined });
  await refresh.click();
  await expect.element(tryAgain).not.toBeInTheDocument();
  rakazo.moveTask({ phase: "stopped" });
  await refresh.click();
  await expect.element(stopped).toBeVisible();
  await expect.element(tryAgain).not.toBeInTheDocument();
  rakazo.moveTask({ phase: "plan_ready", planVersion: 2 });
  await refresh.click();
  rakazo.approvals.lose = false;
  await screen.getByRole("button", { name: "Approve plan v2" }).click();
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
    ["/rpc/devWorkspace/plans/approve", "home"],
    ["/rpc/devWorkspace/plans/approve", "home"],
    ["/rpc/threads/send", "home"],
    ["/rpc/devWorkspace/candidates/accept", "home"],
  ]);
  expect(rakazo.writes[2]).toEqual(rakazo.writes[1]);
  expect(rakazo.writes[0]?.input).toMatchObject({
    projectId: "home-rakazo",
    botId: "home-chief",
    title: "Fix the clock",
    modelProvider: "openai-compatible",
    modelId: opus,
    thinkingLevel: "xhigh",
  });

  const accept = screen.getByRole("button", { name: "Accept on new branch" });
  rakazo.offerChange("second", 2);
  await refresh.click();
  rakazo.accepts.branchInTheWay = true;
  rakazo.accepts.lose = true;
  await accept.click();
  await expect.element(screen.getByText(/Rakazo didn't answer/)).toBeVisible();
  rakazo.accepts.lose = false;
  await tryAgain.click();
  await expect.element(screen.getByText(/This change isn't accepted in Rakazo/)).toBeVisible();
  await accept.click();
  await expect.element(screen.getByText(branchRefusal, { exact: false })).toBeVisible();

  const refusal = screen.getByText(/Revision 2.*is in the way/);
  rakazo.accepts.branchInTheWay = false;
  rakazo.moveTask({ phase: "stopped" });
  await refresh.click();
  await expect.element(stopped).toBeVisible();
  await expect.element(refusal).toBeVisible();
  rakazo.offerChange("third", 3);
  await refresh.click();
  await expect.element(accept).toBeVisible();
  await expect.element(refusal).toBeVisible();
  rakazo.accepts.lose = true;
  await accept.click();
  await expect.element(screen.getByText(/Rakazo didn't answer/)).toBeVisible();
  rakazo.offerChange("fourth", 4);
  await refresh.click();
  await accept.click();
  await expect.element(screen.getByText(/Rakazo didn't answer/)).toBeVisible();
  rakazo.accepts.lose = false;
  await refresh.click();
  await expect.element(screen.getByText("rakazo/fix-clock")).toBeVisible();
  rakazo.offerChange("fourth", 4);
  await refresh.click();
  await accept.click();
  await expect.element(screen.getByText("rakazo/fix-clock")).toBeVisible();
  const [, ...accepted] = rakazo.writes
    .filter(({ path }) => path.endsWith("/accept"))
    .map(({ input }) => input);
  expect(accepted.map(({ candidateId }) => candidateId)).toEqual([
    "second",
    "second",
    "second",
    "third",
    "fourth",
    "fourth",
  ]);
  expect(accepted[1]).toEqual(accepted[0]);
  expect(new Set(accepted.map(({ operationKey }) => operationKey)).size).toBe(5);

  rakazo.access.readOnly = true;
  rakazo.moveTask({ phase: "plan_ready", planVersion: 3 });
  await refresh.click();
  await screen.getByRole("button", { name: "Approve plan v3" }).click();
  await expect.element(screen.getByText("Rakazo denied access to rakazo")).toBeVisible();
  rakazo.offerChange("fifth", 5);
  await refresh.click();
  await accept.click();
  await expect.element(screen.getByText(/Revision 5.*denied access to rakazo/)).toBeVisible();
});

it("asks on a model and effort picked by keyboard, then switches the task's next turn without a run", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home", "work"],
    connections: [t3CodeConnection],
    askedPhase: "new",
  });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await prompt.fill("Why does the clock drift?");
  const askModel = screen.getByRole("button", { name: /^Model for Chief/ });
  await expect.element(askModel).toBeVisible();
  (askModel.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByPlaceholder("Search models...")).toHaveFocus();
  await userEvent.keyboard("gpt{Enter}");
  // A picked model hands focus to its own efforts: no xhigh here, so the default is medium.
  await expect.element(page.getByRole("radio", { name: /^Medium/ })).toHaveFocus();
  await expect.element(page.getByRole("radio", { name: "Extra High" })).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowDown}{Enter}{Escape}");
  await expect.element(askModel).toHaveAccessibleName("Model for Chief: GPT-5.5 · Codex, High");
  await expect.element(prompt).toHaveValue("Why does the clock drift?");
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  rakazo.releaseTask();

  const nextModel = screen.getByRole("button", { name: /^Model for the next turn/ });
  await expect
    .element(nextModel)
    .toHaveAccessibleName("Model for the next turn: GPT-5.5 · Codex, High");
  // Picks made while Rakazo is slow are sent one at a time, and only the last of them.
  const firstUpdate = Promise.withResolvers<void>();
  rakazo.updates.hold = firstUpdate.promise;
  await nextModel.click();
  await page.getByPlaceholder("Search models...").fill("opus");
  await userEvent.keyboard("{Enter}");
  // High was picked by hand and Opus has it, so it carries over.
  await expect.element(page.getByRole("radio", { name: "High", exact: true })).toBeChecked();
  await page.getByRole("radio", { name: "Low" }).click();
  await page.getByRole("radio", { name: "Max" }).click();
  await page.getByRole("radio", { name: "Max" }).click();
  await userEvent.keyboard("{Escape}");
  expect(rakazo.writes).toHaveLength(2);
  firstUpdate.resolve();
  await expect
    .element(nextModel)
    .toHaveAccessibleName("Model for the next turn: Claude Opus 5.5 · Claude, Max");
  await expect.poll(() => rakazo.writes.length).toBe(3);
  await expect.element(nextModel).toBeEnabled();

  const saved = (modelId: string, thinkingLevel: string) => ({
    modelProvider: "openai-compatible",
    modelId,
    thinkingLevel,
  });
  expect(rakazo.writes).toEqual([
    {
      path: "/rpc/devWorkspace/tasks/create",
      spaceId: "home",
      input: expect.objectContaining({ botId: "home-chief", ...saved(gpt, "high") }),
    },
    {
      path: "/rpc/devWorkspace/tasks/update",
      spaceId: "home",
      input: { taskId: "task", ...saved(opus, "high") },
    },
    {
      path: "/rpc/devWorkspace/tasks/update",
      spaceId: "home",
      input: { taskId: "task", ...saved(opus, "max") },
    },
  ]);
  // Going back at once is a new switch, though no later read has confirmed the last one.
  const secondUpdate = Promise.withResolvers<void>();
  rakazo.updates.hold = secondUpdate.promise;
  await nextModel.click();
  await page.getByRole("radio", { name: "Low" }).click();
  await page.getByRole("radio", { name: "High", exact: true }).click();
  await page.getByRole("radio", { name: "Low" }).click();
  await userEvent.keyboard("{Escape}");
  secondUpdate.resolve();
  await expect.element(nextModel).toHaveAccessibleName(/Claude Opus 5.5 · Claude, Low$/);
  await expect.element(nextModel).toBeEnabled();
  // The task's switch leaves the bot's pick alone, and another workspace starts on its own.
  await expect.element(askModel).toHaveAccessibleName("Model for Chief: GPT-5.5 · Codex, High");
  await screen.getByRole("button", { name: /Workspace/ }).click();
  await page.getByRole("menuitemradio", { name: "Personal" }).nth(1).click();
  await expect
    .element(askModel)
    .toHaveAccessibleName("Model for Chief: Claude Opus 5.5 · Claude, Extra High");
  await screen.getByRole("button", { name: /Workspace/ }).click();
  await page.getByRole("menuitemradio", { name: "Personal" }).nth(0).click();
  await expect.element(askModel).toHaveAccessibleName("Model for Chief: GPT-5.5 · Codex, High");
  expect(rakazo.writes.slice(3)).toEqual([
    {
      path: "/rpc/devWorkspace/tasks/update",
      spaceId: "home",
      input: { taskId: "task", ...saved(opus, "low") },
    },
  ]);
});

it("keeps the task's real model on screen when a switch fails or Rakazo dropped the model", async () => {
  const connections = [{ ...t3CodeConnection }];
  const rakazo = serveRakazo({ projectIn: ["home"], connections, askedPhase: "new" });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("textbox", { name: "Ask Chief" }).fill("Why does the clock drift?");
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  rakazo.releaseTask();
  const nextModel = screen.getByRole("button", { name: /^Model for the next turn/ });
  await expect.element(nextModel).toBeVisible();
  const onOpus = "Model for the next turn: Claude Opus 5.5 · Claude, Extra High";
  const pickGpt = async () => {
    await nextModel.click();
    await page.getByPlaceholder("Search models...").fill("gpt");
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Escape}");
  };

  // Picking what the task already runs on sends nothing.
  await nextModel.click();
  await page.getByPlaceholder("Search models...").fill("opus");
  await userEvent.keyboard("{Enter}{Escape}");
  expect(rakazo.writes).toHaveLength(1);

  rakazo.updates.lose = true;
  await pickGpt();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "Rakazo didn't answer. The next turn may not run on GPT-5.5 · Codex · Medium.",
    );
  await expect.element(nextModel).toHaveAccessibleName(onOpus);

  // Rakazo turned the model off since this page read it, so the retry sends nothing.
  connections[0] = { ...t3CodeConnection, enabledModelIds: [opus] };
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Rakazo no longer offers GPT-5.5 · Codex · Medium.");
  await expect.element(nextModel).toHaveAccessibleName(onOpus);
  await expect.element(screen.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  // The retry button left with its offer, so focus is on the picker it retried.
  await expect.element(nextModel).toHaveFocus();
  expect(rakazo.writes.map(({ path }) => path)).toEqual([
    "/rpc/devWorkspace/tasks/create",
    "/rpc/devWorkspace/tasks/update",
  ]);
});

it("offers a bot's own model from another provider, and lets a task go back to following it", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    askedPhase: "new",
    botModel: { provider: "anthropic", modelId: "claude-opus-4-5" },
  });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const askModel = screen.getByRole("button", { name: /^Model for Chief/ });
  await expect
    .element(askModel)
    .toHaveAccessibleName("Model for Chief: Chief default · claude-opus-4-5");
  await askModel.click();
  await page.getByPlaceholder("Search models...").fill("gpt");
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("{Escape}");
  await screen.getByRole("textbox", { name: "Ask Chief" }).fill("Why does the clock drift?");
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  rakazo.releaseTask();

  const nextModel = screen.getByRole("button", { name: /^Model for the next turn/ });
  await expect.element(nextModel).toHaveAccessibleName(/GPT-5.5 · Codex, Medium$/);
  await nextModel.click();
  await page.getByPlaceholder("Search models...").fill("default");
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("{Escape}");
  await expect
    .element(nextModel)
    .toHaveAccessibleName("Model for the next turn: Chief default · claude-opus-4-5");
  await expect.poll(() => rakazo.writes.length).toBe(2);
  expect(rakazo.writes[1]).toEqual({
    path: "/rpc/devWorkspace/tasks/update",
    spaceId: "home",
    input: { taskId: "task", modelProvider: null, modelId: null, thinkingLevel: null },
  });
});

it("names a model T3 or Rakazo can't run now and asks nothing until another is picked", async () => {
  const connections = [{ ...t3CodeConnection }];
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections,
    botModel: { provider: "openai-compatible", modelId: "claudeAgent/retired" },
  });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const askModel = screen.getByRole("button", { name: /^Model for Chief/ });
  await expect
    .element(askModel)
    .toHaveAccessibleName("Model for Chief: retired · Claude (Unavailable)");
  await screen.getByRole("textbox", { name: "Ask Chief" }).fill("Fix the clock");
  await screen.getByRole("button", { name: "Ask Chief" }).click({ force: true });
  const pick = async (model: string) => {
    await askModel.click();
    await page.getByPlaceholder("Search models...").fill(model);
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Escape}");
  };
  await pick("gpt");
  expect(rakazo.writes).toEqual([]);

  // Rakazo turned the model off since this page read the connection, so asking creates nothing.
  connections[0] = { ...t3CodeConnection, enabledModelIds: [opus] };
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Rakazo no longer offers GPT-5.5 · Codex · Medium.");
  await expect
    .element(askModel)
    .toHaveAccessibleName("Model for Chief: GPT-5.5 · Codex · Medium (Unavailable)");
  expect(rakazo.writes).toEqual([]);

  await pick("opus");
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  await expect.poll(() => rakazo.writes.length).toBe(1);
  expect(rakazo.writes[0]?.input).toMatchObject({ modelId: opus, thinkingLevel: "xhigh" });
  rakazo.releaseTask();
});

it("holds the next turn's model while the bot is working", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    askedPhase: "working",
  });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("textbox", { name: "Ask Chief" }).fill("Fix the clock");
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  rakazo.releaseTask();
  await expect
    .element(screen.getByRole("button", { name: /^Model for the next turn/ }))
    .toBeDisabled();
  await expect.element(screen.getByRole("button", { name: /^Model for Chief/ })).toBeEnabled();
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

it("keeps a known answer in every place that names it while another task is open", async () => {
  const answered = savedTask("answered", "Which file formats bytes?", "new", true);
  const rakazo = serveRakazo({
    projectIn: ["home"],
    savedTasks: [
      answered,
      savedTask("asked", "Why does the clock drift?", "new", false),
      savedTask("planned", "Round the clock", "plan_ready", true),
      savedTask("running", "Speed up the tests", "working", true),
    ],
  });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const answeredRow = screen.getByRole("button", { name: /^Which file formats bytes\?/ });
  const askedRow = screen.getByRole("button", { name: /^Why does the clock drift\?/ });
  const paneUnder = async (name: string) => {
    const heading = screen.getByRole("heading", { name });
    await expect.element(heading).toBeVisible();
    return page.elementLocator(heading.element().parentElement!);
  };

  await expect.element(answeredRow).toMatchTextContent("Answered");
  await expect.element(askedRow).toMatchTextContent("New");
  await expect.element(screen.getByRole("heading", { name: "Needs you 1" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "In progress 1" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Tasks 2" })).toBeVisible();
  const overview = await paneUnder("Task status");
  await expect.element(overview).toMatchTextContent(/Answered\s*1/);
  await expect.element(overview).toMatchTextContent(/New\s*1/);
  expect(rakazo.chatReads).toEqual([]);

  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await prompt.fill("An unrelated thought");
  await answeredRow.click();
  await expect.element(await paneUnder("Which file formats bytes?")).toMatchTextContent("Answered");
  rakazo.chatReads.length = 0;
  await askedRow.click();
  const asked = await paneUnder("Why does the clock drift?");
  await expect.element(asked).toMatchTextContent("It rounds in");
  await expect.element(asked).toMatchTextContent("New");
  await expect.element(askedRow).toMatchTextContent("New");
  await expect.element(answeredRow).toMatchTextContent("Answered");
  await expect.element(prompt).toHaveValue("An unrelated thought");

  answered.hasAnswer = false;
  await screen.getByRole("button", { name: "Refresh" }).click();
  await expect.element(answeredRow).toMatchTextContent("New");
  expect(new Set(rakazo.chatReads.map(({ input }) => input.devTaskId))).toEqual(new Set(["asked"]));
  await screen.getByRole("button", { name: "Overview" }).click();
  const cleared = await paneUnder("Task status");
  await expect.element(cleared).toMatchTextContent(/New\s*2/);
  await expect.element(cleared).not.toMatchTextContent("Answered");
});

it("returns to the open task and the unsent prompt's caret after a visit to another page", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    savedTasks: [
      savedTask("drift", "Why does the clock drift?", "new", true),
      savedTask("zones", "How are time zones stored?", "new", false),
    ],
  });
  const app = (onRakazo: boolean) => (
    <>
      <button type="button">Rakazo projects</button>
      {onRakazo && <RakazoHome origin={origin} t3Models={t3Models} />}
    </>
  );
  await using screen = await render(app(true));
  const sidebarEntry = screen.getByRole("button", { name: "Rakazo projects" });
  const openTask = screen.getByRole("heading", { name: "Why does the clock drift?" });
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  const place = () => {
    const field = prompt.query() as HTMLTextAreaElement | null;
    return {
      openTask: openTask.query()?.textContent,
      draft: field?.value,
      selection: [field?.selectionStart, field?.selectionEnd],
    };
  };

  await screen.getByRole("button", { name: /^Why does the clock drift\?/ }).click();
  await expect.element(openTask).toBeVisible();
  await prompt.fill("Check clock skew before rerunning");
  await userEvent.keyboard("{ArrowLeft>27/}");
  const left = {
    openTask: "Why does the clock drift?",
    draft: "Check clock skew before rerunning",
    selection: [6, 6],
  };
  expect(place()).toEqual(left);

  await screen.rerender(app(false));
  await expect.element(prompt).not.toBeInTheDocument();
  await sidebarEntry.click();
  rakazo.chatReads.length = 0;
  await screen.rerender(app(true));
  await expect.element(prompt).toBeVisible();

  await expect.poll(place).toEqual(left);
  await expect.element(sidebarEntry).toHaveFocus();
  await expect
    .poll(() => new Set(rakazo.chatReads.map(({ input }) => input.devTaskId)))
    .toEqual(new Set(["drift"]));
  expect(rakazo.writes).toEqual([]);
});

it("lists every project's pending decisions under Needs me, and no event moves the open one", async () => {
  const planned = savedTask("planned", "Round the clock", "plan_ready", false);
  const savedTasks = [
    savedTask("answered", "Which file formats bytes?", "new", true),
    savedTask("running", "Speed up the tests", "working", false),
    savedTask("halted", "Rename the export", "stopped", false),
    planned,
    savedTask("checked", "Format byte counts", "verified", false),
    { ...savedTask("elsewhere", "Raise the limit", "plan_ready", false), projectId: "home-t3code" },
  ];
  const rakazo = serveRakazo({ projectIn: ["home"], savedTasks });
  rakazo.projects.push({ id: "home-t3code", spaceId: "home", repositoryKey: "t3code" });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await prompt.fill("An unrelated thought");
  const needsMe = screen.getByRole("button", { name: "Needs me 3", exact: true });
  await expect.element(needsMe).toHaveAttribute("aria-pressed", "false");
  await expect.element(screen.getByRole("heading", { name: "Needs you 3" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Rename the export/ })).toBeVisible();
  needsMe.element().focus();
  await userEvent.keyboard("{Enter}");

  const rows = () =>
    screen
      .getByRole("region", { name: "Needs me" })
      .getByRole("button")
      .elements()
      .map((row) => row.textContent);
  await expect
    .poll(rows)
    .toEqual([
      "Round the clockPlan readyrakazo · Chief",
      "Format byte countsChecks passedrakazo · Chief",
      "Raise the limitPlan readyt3code · Chief",
    ]);
  await screen.getByRole("button", { name: /^Round the clock/ }).click();
  await expect.element(screen.getByRole("button", { name: "Approve plan v1" })).toBeVisible();
  await expect.element(needsMe).toBeVisible();
  const openRow = document.activeElement;

  planned.phase = "working";
  savedTasks.unshift(savedTask("asked", "Name the new flag", "asking", false));
  rakazo.signal("runs");
  await expect
    .poll(rows)
    .toEqual([
      "Round the clockWorkingrakazo · Chief",
      "Format byte countsChecks passedrakazo · Chief",
      "Raise the limitPlan readyt3code · Chief",
      "Name the new flagWaiting for inputrakazo · Chief",
    ]);
  await expect.element(needsMe).toBeVisible();
  expect(document.activeElement).toBe(openRow);
  await expect.element(prompt).toHaveValue("An unrelated thought");

  const elsewhere = screen.getByRole("button", { name: /^Raise the limit/ });
  await elsewhere.click();
  await expect.element(screen.getByRole("heading", { name: "Raise the limit" })).toBeVisible();
  await expect
    .element(screen.getByRole("combobox", { name: "Project" }))
    .toMatchTextContent("t3code");
  await expect.element(elsewhere).toHaveFocus();
  await expect.poll(rows).toHaveLength(3);

  rakazo.access.unreadableProjects.push("home-rakazo");
  rakazo.signal("runs");
  await expect.element(screen.getByText("Couldn't read what needs you in rakazo.")).toBeVisible();
  await expect.poll(rows).toEqual(["Raise the limitPlan readyt3code · Chief"]);
  const partial = screen.getByRole("button", { name: "Needs me 1+", exact: true });
  await partial.click();
  await expect.element(screen.getByRole("heading", { name: "Needs you 1" })).toBeVisible();
  expect(rakazo.writes).toEqual([]);
});

it("resumes the last open task from any project on its live state, and says when that is only the last known", async () => {
  const planned = savedTask("planned", "Round the clock", "plan_ready", false);
  const rakazo = serveRakazo({ projectIn: ["home"], savedTasks: [planned] });
  rakazo.projects.push({ id: "home-t3code", spaceId: "home", repositoryKey: "t3code" });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  const resume = screen.getByRole("button", { name: /^Resume/ });
  const openTask = screen.getByRole("heading", { name: "Round the clock" });
  await prompt.fill("Check clock skew");
  await userEvent.keyboard("{ArrowLeft>10/}");
  await expect.element(resume).not.toBeInTheDocument();
  await screen.getByRole("button", { name: /^Round the clock/ }).click();
  await expect.element(openTask).toBeVisible();
  await screen.getByRole("button", { name: "Overview" }).click();
  await expect.element(openTask).not.toBeInTheDocument();
  await screen.rerender(<></>);
  await screen.rerender(<RakazoHome origin={origin} t3Models={t3Models} />);
  await expect
    .element(resume)
    .toMatchTextContent("Resume Round the clockNext: approve the plan · Plan ready");

  const project = screen.getByRole("combobox", { name: "Project" });
  await project.click();
  await page.getByRole("option", { name: "t3code" }).click();
  await expect.element(screen.getByText("No project tasks yet")).toBeVisible();
  planned.phase = "failed";
  rakazo.signal("runs");
  await expect.element(resume).toMatchTextContent("Next: review and accept the change · Failed");
  resume.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(openTask).toBeVisible();
  await expect.element(project).toMatchTextContent("rakazo");
  await expect.element(prompt).toHaveValue("Check clock skew");
  expect((prompt.element() as HTMLTextAreaElement).selectionStart).toBe(6);

  await screen.getByRole("button", { name: /Workspace/ }).click();
  await page.getByRole("menuitemradio", { name: "Personal" }).nth(1).click();
  await expect.element(screen.getByRole("button", { name: /^Import… rakazo/ })).toBeVisible();
  await expect.element(resume).not.toBeInTheDocument();
  await screen.getByRole("button", { name: /Workspace/ }).click();
  await page.getByRole("menuitemradio", { name: "Personal" }).nth(0).click();
  await expect.element(resume).toMatchTextContent("Next: review and accept the change · Failed");

  window.dispatchEvent(new Event("offline"));
  await expect.element(screen.getByText(/Rakazo disconnected/)).toBeVisible();
  await expect.element(resume).toMatchTextContent("Resume Round the clockLast known: Failed");
  await expect.element(resume).not.toMatchTextContent("Next:");
  expect(rakazo.writes).toEqual([]);
});

it.each(["workspace", "task"])(
  "opens what is left when the %s left open is gone, and reads no chat",
  async (gone) => {
    const drift = {
      ...savedTask("drift", "Why does the clock drift?", "new", true),
      projectId: "work-rakazo",
    };
    const savedTasks = [
      drift,
      savedTask("zones", "How are time zones stored?", "new", true),
      { ...savedTask("bytes", "Which file formats bytes?", "new", true), projectId: "work-rakazo" },
    ];
    const rakazo = serveRakazo({ projectIn: ["home", "work"], savedTasks });
    await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
    await screen.getByRole("button", { name: /Workspace/ }).click();
    await page.getByRole("menuitemradio", { name: "Personal" }).nth(1).click();
    await screen.getByRole("button", { name: /^Why does the clock drift\?/ }).click();
    await expect
      .element(screen.getByRole("heading", { name: "Why does the clock drift?" }))
      .toBeVisible();
    await screen.rerender(<></>);

    if (gone === "workspace") rakazo.access.refusedSpaces.push("work");
    if (gone === "task") savedTasks.splice(0, 1);
    rakazo.chatReads.length = 0;
    await screen.rerender(<RakazoHome origin={origin} t3Models={t3Models} />);
    const left = {
      workspace: screen.getByRole("button", { name: /^How are time zones stored\?/ }),
      task: screen.getByText("Task unavailable"),
    }[gone]!;
    await expect.element(left).toBeVisible();
    await expect.element(screen.getByText("Why does the clock drift?")).not.toBeInTheDocument();
    expect(rakazo.chatReads).toEqual([]);
    expect(rakazo.writes).toEqual([]);
  },
);

it("keeps each project's draft to itself and says why no T3 model is offered", async () => {
  const rakazo = serveRakazo({ projectIn: ["home", "work"] });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await expect.element(screen.getByText(/Add a model connection named/)).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /^Model for Chief/ }))
    .not.toBeInTheDocument();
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

it("keeps the project it opened by default, and opens no other once that one is archived", async () => {
  const rakazo = serveRakazo({ projectIn: ["home"] });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  const project = screen.getByRole("combobox", { name: "Project" });
  using _focus = { [Symbol.dispose]: createWorkspaceFocusController(document).dispose };
  await prompt.fill("Only for rakazo");

  window.dispatchEvent(new Event("offline"));
  await expect.element(screen.getByText(/Rakazo disconnected/)).toBeVisible();
  await expect.poll(() => document.activeElement).not.toBe(document.body);
  await expect.element(screen.getByRole("button", { name: "Refresh" })).not.toHaveFocus();
  const resting = document.activeElement;
  // Rakazo lists the latest change first, so work elsewhere moves the open project down.
  rakazo.projects.unshift({ id: "home-t3code", spaceId: "home", repositoryKey: "t3code" });
  window.dispatchEvent(new Event("online"));
  await expect.element(project).toMatchTextContent("rakazo");
  await expect.element(prompt).toHaveValue("Only for rakazo");
  expect(document.activeElement).toBe(resting);
  await userEvent.keyboard(" {Tab}");
  await expect.element(project).toHaveFocus();
  await screen.rerender(<></>);
  await screen.rerender(<RakazoHome origin={origin} t3Models={t3Models} />);
  await expect.element(project).toMatchTextContent("rakazo");
  await expect.element(prompt).toHaveValue("Only for rakazo");

  const [archived] = rakazo.projects.splice(1, 1);
  await screen.getByRole("button", { name: "Refresh" }).click();
  await expect.element(prompt).not.toBeInTheDocument();
  window.dispatchEvent(new Event("offline"));
  await expect.element(screen.getByText(/Rakazo disconnected/)).toBeVisible();
  window.dispatchEvent(new Event("focus"));
  await expect.element(project).not.toMatchTextContent("t3code");
  await expect.element(prompt).not.toBeInTheDocument();
  rakazo.projects.push(archived!);
  window.dispatchEvent(new Event("focus"));
  await expect.element(prompt).toHaveValue("Only for rakazo");
  expect(rakazo.writes).toEqual([]);
});

it.each([
  {
    answer: "refuses",
    failure: { code: "FORBIDDEN", status: 403, message: "Forbidden" },
    pane: "Select a task to inspect its changes and checks.",
  },
  {
    answer: "can't read",
    failure: { code: "SERVICE_UNAVAILABLE", status: 503, message: "Service Unavailable" },
    pane: "Task unavailable",
  },
  { answer: "never answers for", failure: null, pane: "Loading…" },
  { answer: "drops its reply about", failure: "cut" as const, pane: "Task unavailable" },
])("keeps the project, draft and retry when Rakazo $answer a task", async ({ failure, pane }) => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    savedTasks: [
      {
        id: "bytes",
        title: "Format byte counts",
        projectId: "home-t3code",
        botId: "home-chief",
        phase: "new",
        version: 1,
        botModel: { provider: "openai-compatible", modelId: opus },
        model: { provider: null, modelId: null, thinkingLevel: null },
        failure,
      },
    ],
  });
  rakazo.projects.push({ id: "home-t3code", spaceId: "home", repositoryKey: "t3code" });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const project = screen.getByRole("combobox", { name: "Project" });
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await project.click();
  await page.getByRole("option", { name: "t3code" }).click();
  await expect.element(project).toMatchTextContent("t3code");
  await prompt.fill("Fix the clock");
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  await expect.poll(() => rakazo.writes).toHaveLength(1);
  await screen.getByRole("button", { name: /^Format byte counts/ }).click();
  await expect.element(screen.getByText(pane)).toBeVisible();
  rakazo.asks.end = "lost";
  rakazo.releaseTask();

  await expect
    .element(screen.getByRole("alert"))
    .toMatchTextContent("A retry won't add a second task.");
  if (failure === null || failure === "cut") {
    const taskReads = () =>
      rakazo.requests.filter(({ path }) => path === "/rpc/devWorkspace/tasks/get").length;
    const readsBefore = taskReads();
    window.dispatchEvent(new Event("offline"));
    await expect.element(screen.getByText(/Rakazo disconnected/)).toBeVisible();
    window.dispatchEvent(new Event("online"));
    await expect.poll(taskReads).toBeGreaterThan(readsBefore);
    await expect.element(screen.getByText(pane)).toBeVisible();
  }
  await expect.element(project).toMatchTextContent("t3code");
  await expect.element(prompt).toHaveValue("Fix the clock");
  rakazo.asks.end = "created";
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect.element(screen.getByRole("heading", { name: "Fix the clock" })).toBeVisible();
  expect(rakazo.writes).toHaveLength(2);
  expect(rakazo.writes[1]).toEqual(rakazo.writes[0]);
});

it.each([
  { when: "comes back to the page", leaves: true, race: false },
  { when: "focuses the page", leaves: false, race: false },
  { when: "focuses the page as Rakazo names the first", leaves: false, race: true },
])(
  "shows a second account none of the first one's words when it $when",
  async ({ leaves, race }) => {
    const rakazo = serveRakazo({ projectIn: ["home"] });
    await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
    const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
    await prompt.fill("Private words");
    const search = screen.getByRole("searchbox", { name: "Find task or bot" });
    await search.fill("Private search");
    const unguarded = () =>
      rakazo.requests.filter(({ path, expected }) => path !== "/rpc/me" && expected === null);
    expect(unguarded()).toEqual([]);

    if (race) rakazo.signedIn.next = "second";
    else rakazo.signedIn.as = "second";
    if (leaves) {
      await screen.rerender(<></>);
      await screen.rerender(<RakazoHome origin={origin} t3Models={t3Models} />);
    } else window.dispatchEvent(new Event("focus"));
    await expect
      .poll(() => rakazo.requests.some(({ expected }) => expected === "second"))
      .toBe(true);
    await expect.element(prompt).toHaveValue("");
    await expect.element(search).toHaveValue("");
    expect(unguarded()).toEqual([]);
    // The second account starts on its own default, never on what the first one had open.
    expect(rakazo.requests.find(({ expected }) => expected === "second")?.spaceId).toBe(null);
    expect(rakazo.writes).toEqual([]);
  },
);

it("sends nothing as an account that replaced the one on screen, and forgets the first one's words", async () => {
  const rakazo = serveRakazo({ projectIn: ["home"], connections: [t3CodeConnection] });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await prompt.fill("Private words");
  rakazo.signedIn.as = "second";
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  await expect.element(prompt).toHaveValue("");
  expect(rakazo.writes).toEqual([]);

  rakazo.signedIn.as = "first";
  window.dispatchEvent(new Event("focus"));
  await expect.element(prompt).toHaveValue("");
});

it("keeps nothing once the session ends, even for the account that ended it", async () => {
  const rakazo = serveRakazo({ projectIn: ["home"] });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  const search = screen.getByRole("searchbox", { name: "Find task or bot" });
  await prompt.fill("Private words");
  await search.fill("Private search");
  rakazo.signedIn.as = null;
  window.dispatchEvent(new Event("focus"));
  await expect.element(screen.getByRole("link", { name: "Sign in to Rakazo" })).toBeVisible();

  rakazo.requests.length = 0;
  rakazo.signedIn.as = "first";
  window.dispatchEvent(new Event("focus"));
  await expect.element(prompt).toHaveValue("");
  await expect.element(search).toHaveValue("");
  const opened = rakazo.requests.find(({ path }) => path === "/rpc/spaces/list");
  expect(opened?.spaceId).toBe(null);
});

it("keeps undo in the private note out of the draft, and never brings a cleared word back", async () => {
  serveRakazo({ projectIn: ["home"], connections: [t3CodeConnection] });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  const note = page.getByRole("textbox", { name: "Private note" });
  const undo = () => userEvent.keyboard("{Control>}z{/Control}");
  await userEvent.type(prompt, "Fix the clock");
  await screen.getByRole("button", { name: "Note", exact: true }).click();
  await expect.element(note).toHaveFocus();
  await userEvent.keyboard("wombat");
  await undo();
  await expect.element(note).toHaveValue("");
  await undo();
  await undo();
  await userEvent.keyboard("kettle");
  await expect.element(note).toHaveValue("kettle");
  await expect.element(prompt).toHaveValue("Fix the clock");

  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect.element(note).toHaveValue("");
  await undo();
  await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}j");
  await expect.element(note).toHaveValue("j");
  await expect.element(prompt).toHaveValue("Fix the clock");

  await userEvent.keyboard("{Escape}");
  await expect.element(prompt).toHaveFocus();
  await undo();
  await expect.element(prompt).not.toHaveValue("Fix the clock");
});

it("keeps a draft and its unanswered ask on the picked bot, and offers no other in its place", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    extraBot: true,
  });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const bot = screen.getByRole("combobox", { name: "Bot" });
  await bot.click();
  await page.getByRole("option", { name: "Builder" }).click();
  const prompt = screen.getByRole("textbox", { name: "Ask Builder" });
  await prompt.fill("Fix the clock");
  await screen.getByRole("button", { name: "Ask Builder" }).click();
  await expect.poll(() => rakazo.writes).toHaveLength(1);

  await screen.rerender(<></>);
  rakazo.bots.pop();
  await screen.rerender(<RakazoHome origin={origin} t3Models={t3Models} />);
  await expect.element(prompt).toHaveValue("Fix the clock");
  await expect.element(bot).toMatchTextContent("Builder (Unavailable)");
  await screen.getByRole("button", { name: "Ask Builder" }).click({ force: true });

  rakazo.bots.push("Builder");
  await screen.getByRole("button", { name: "Refresh" }).click();
  await expect.element(bot).not.toMatchTextContent("Unavailable");
  expect(rakazo.writes).toHaveLength(1);
  rakazo.releaseTask();
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect.element(prompt).toHaveValue("");
  expect(rakazo.writes).toHaveLength(2);
  expect(rakazo.writes[1]).toEqual(rakazo.writes[0]);
});

it("retries a lost ask on the model it was sent on after the bot's default changes", async () => {
  const botModel = { provider: "openai-compatible", modelId: opus };
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    botModel,
    extraBot: true,
  });
  rakazo.bots.pop();
  rakazo.releaseTask();
  rakazo.asks.end = "lost";
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  await prompt.fill("Fix the clock");
  await screen.getByRole("button", { name: "Ask Chief" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Rakazo didn't answer. A retry won't add a second task.");

  botModel.modelId = gpt;
  // Builder arrives in the same read as Chief's new default.
  rakazo.bots.push("Builder");
  await screen.getByRole("button", { name: "Refresh" }).click();
  await expect.element(screen.getByRole("combobox", { name: "Bot" })).toBeVisible();
  const askModel = screen.getByRole("button", { name: /^Model for Chief/ });
  await expect.element(askModel).toHaveAccessibleName(/Claude Opus 5.5 · Claude, Extra High$/);
  rakazo.asks.end = "created";
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect.element(prompt).toHaveValue("");
  expect(rakazo.writes).toHaveLength(2);
  expect(rakazo.writes[1]).toEqual(rakazo.writes[0]);
  await expect.element(askModel).toHaveAccessibleName(/GPT-5.5 · Codex, Medium$/);
});

it("says why Rakazo refused an ask, never that it didn't answer, and keeps its key", async () => {
  const rakazo = serveRakazo({ projectIn: ["home"], connections: [t3CodeConnection] });
  rakazo.releaseTask();
  rakazo.asks.end = { code: "FORBIDDEN", status: 403, message: "Forbidden" };
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  const ask = screen.getByRole("button", { name: "Ask Chief" });
  const alert = screen.getByRole("alert");
  await prompt.fill("Fix the clock");
  await ask.click();
  await expect.element(alert).toHaveTextContent("Rakazo denied access to rakazo");

  await screen.rerender(<></>);
  await screen.rerender(<RakazoHome origin={origin} t3Models={t3Models} />);
  await expect.element(prompt).toHaveValue("Fix the clock");
  await expect.element(ask).toBeVisible();
  await expect.element(alert).not.toBeInTheDocument();

  rakazo.asks.end = { code: "CONFLICT", status: 409, message: "Stop teaching first" };
  await ask.click();
  await expect.element(alert).toHaveTextContent("Stop teaching first");
  await prompt.fill("Fix the clock now");
  await prompt.fill("Fix the clock");
  await expect.element(ask).toBeVisible();
  await expect.element(alert).not.toBeInTheDocument();

  rakazo.asks.end = "created";
  await ask.click();
  await expect.element(prompt).toHaveValue("");
  expect(rakazo.writes).toHaveLength(3);
  expect(rakazo.writes[2]).toEqual(rakazo.writes[0]);
});
