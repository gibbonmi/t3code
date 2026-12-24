import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent, type Locator } from "vite-plus/test/browser";

import { fakeTimers, render, stubGlobal } from "../../test/render";
import { liveT3Models } from "./RakazoAsk.logic";
import { RakazoHome } from "./RakazoHome";
import { forgetVisit } from "./RakazoVisit";
import { toastManager } from "./ui/toast";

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
  botModel: { provider: string | null; modelId: string | null };
  model: { provider: unknown; modelId: unknown; thinkingLevel: unknown };
  failure?: { code: string; status: number; message: string } | "cut" | null | undefined;
  change?: { id: string; sequence: number } & Record<string, unknown>;
  detail?: Record<string, unknown>;
  run?: Record<string, unknown> | null;
  /** The change stays while a revised plan waits for approval. */
  revised?: boolean;
};
type ServedMessage = {
  id: string;
  seq: number;
  role: string;
  runId?: string;
  blocks: ReadonlyArray<Record<string, unknown>>;
};

function said(seq: number, role: "user" | "bot", text: string): ServedMessage {
  return { id: `message-${seq}`, seq, role, blocks: [{ kind: "text", text }] };
}

function sentAt(seq: number) {
  return new Date(Date.UTC(2026, 11, 20) + seq * 60_000).toISOString();
}

const writeGrant = {
  planVersion: 1,
  workspaceGeneration: 1,
  operation: "workspace.write",
  status: "granted",
  grantedAt: sentAt(3),
};

/** One Rakazo task as Chief takes it from a plan to an accepted change. */
function taskDetail(task: ServedTask) {
  const accepted = task.phase === "accepted";
  const planVersion = task.planVersion ?? 1;
  const candidate =
    !task.revised && ["plan_ready", "new", "asking", "stopped"].includes(task.phase)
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
    baseRef: "main",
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
    ...task.detail,
  };
}

const branchRefusal =
  'Branch "rakazo/fix-clock" is in the way, so nothing was accepted. Rename it, then accept again.';

function unanswered(request: Request) {
  return new Promise<Response>((_, reject) => {
    request.signal.addEventListener("abort", () => reject(request.signal.reason));
  });
}

function fakeNow() {
  return vi.getMockedSystemTime()?.getTime() ?? 0;
}

/** Rakazo's API for two workspaces both named Personal, each with an idle Chief. */
function serveRakazo({
  projectIn = [] as string[],
  connections = [] as unknown[],
  askedPhase = "plan_ready",
  savedTasks = [] as ServedTask[],
  botModel = { provider: "openai-compatible", modelId: opus } as ServedTask["botModel"],
  extraBot = false,
  reported = { chief: null as Record<string, unknown> | null },
  neverAnnounced = null as string | null,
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
  const reach = { state: "up" as "up" | "refusing" | "hanging" | "listing nothing" | "mute" };
  const signal = (type: string, stream = signals) =>
    stream?.enqueue(
      new TextEncoder().encode(`event: message\ndata: ${JSON.stringify({ json: { type } })}\n\n`),
    );
  // Whose cookies the browser holds, if anyone's.
  const signedIn = { as: "first" as string | null, next: null as string | null };
  const creates: Array<string | null> = [];
  const createReply = Promise.withResolvers<void>();
  const taskReply = Promise.withResolvers<void>();
  const updates = { hold: null as Promise<void> | null, lose: false };
  const approvals = {
    lose: false,
    hold: null as Promise<void> | null,
    refuse: null as string | null,
    goAhead: null as Promise<void> | null,
  };
  const access = { readOnly: false, projectsOff: false };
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
    at: number;
  }> = [];
  const chatReads: Write[] = [];
  const chat = {
    /** Replaces Chief's usual answer once it holds something. */
    messages: [] as ServedMessage[],
    earlier: [] as ServedMessage[],
    threadId: "thread",
    run: null as { id: string; status: string; error: string | null } | null,
    activeRuns: [] as Array<{ id: string; status: string }>,
    lose: false,
    /** What a message or an answer waits for before Rakazo replies. */
    hold: null as Promise<void> | null,
    refuse: null as { code: string; status: number; message: string } | null,
    nonces: new Set<string | undefined>(),
  };
  // Rakazo saves an accept's key before it looks at the branch, so a repeat only returns the task.
  const accepts = { keys: new Set<string | undefined>(), branchInTheWay: false, lose: false };
  const controls = {
    hold: null as Promise<void> | null,
    holdReads: null as Promise<void> | null,
    holdLists: null as Promise<void> | null,
    holdListing: null as Promise<void> | null,
    lose: false,
    refuse: null as string | null,
    land: () => {},
  };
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
    requests.push({ path, spaceId: requested, expected, as: signedIn.as, at: fakeNow() });
    if (reach.state === "refusing") throw new TypeError("Failed to fetch");
    if (reach.state === "hanging") return unanswered(request);
    if (reach.state === "listing nothing" && path === "/rpc/devWorkspace/projects/list")
      return unanswered(request);
    if (signedIn.as === null || (expected !== null && expected !== signedIn.as))
      return Response.json(
        { json: { defined: false, code: "UNAUTHORIZED", status: 401, message: "Unauthorized" } },
        { status: 401 },
      );
    if (
      /create|update|approve|send|accept|answer|stop|retry|recover|checks|undo/.test(request.url)
    ) {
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
        await controls.holdListing;
        return Response.json({
          json: {
            authorizedRepositories: (access.projectsOff ? [] : authorized).map((repository) => ({
              ...repository,
              defaultBaseCommit: "a".repeat(40),
              detectedChecks: [],
            })),
            ...(reported.chief && {
              newTaskModels: [{ botId: spaceId + "-chief", ...reported.chief }],
            }),
          },
        });
      case "/rpc/devWorkspace/projects/list":
        if (access.projectsOff)
          return Response.json(
            { json: { defined: false, code: "FORBIDDEN", status: 403, message: "Forbidden" } },
            { status: 403 },
          );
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
        await controls.holdLists;
        return Response.json({
          json: [...savedTasks, ...(task ? [task] : [])]
            .filter((served) => served.projectId === sent.projectId)
            .map(taskDetail),
        });
      case "/rpc/devWorkspace/tasks/get": {
        await controls.holdReads;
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
            provider: sent.modelProvider ?? null,
            modelId: sent.modelId ?? null,
            thinkingLevel: sent.thinkingLevel ?? null,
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
        await approvals.hold;
        if (approvals.lose) throw new TypeError("Failed to fetch");
        if (approvals.refuse)
          return Response.json(
            { json: { defined: false, code: "CONFLICT", status: 409, message: approvals.refuse } },
            { status: 409 },
          );
        return Response.json({ json: {} });
      case "/rpc/threads/get": {
        const chatTask = findTask(sent.devTaskId);
        chatReads.push({ path: "/rpc/threads/get", spaceId: requested, input: sent });
        // Chief answers in the task's chat and leaves no plan or patch.
        return Response.json({
          json: chatTask && {
            spaceId,
            threadId: chat.threadId,
            botId: chatTask.botId,
            olderCursor: chat.earlier.length ? (chat.messages[0]?.seq ?? null) : null,
            run: chatTask.run ?? chat.run,
            messages: (chat.messages.length
              ? chat.messages
              : [
                  said(1, "user", "Why does it drift?"),
                  {
                    ...said(2, "bot", ""),
                    blocks: [
                      { kind: "steps", steps: [{ label: "Read skill", count: 1, outcomes: {} }] },
                      { kind: "text", text: "It rounds in <b>src/time.mjs</b>." },
                    ],
                  },
                  ...(chatTask.promptedAgain ? [said(3, "user", "Carry on.")] : []),
                ]
            ).map((message) => ({ ...message, createdAt: sentAt(message.seq) })),
            activeRuns: chat.activeRuns,
          },
        });
      }
      case "/rpc/threads/stop":
      case "/rpc/threads/retry":
      case "/rpc/devWorkspace/workspace/recover":
      case "/rpc/devWorkspace/checks/run":
      case "/rpc/devWorkspace/candidates/undoAccept": {
        await controls.hold;
        if (controls.lose) throw new TypeError("Failed to fetch");
        if (controls.refuse)
          return Response.json(
            { json: { defined: false, code: "CONFLICT", status: 409, message: controls.refuse } },
            { status: 409 },
          );
        controls.land();
        const acted = findTask(sent.taskId ?? sent.devTaskId);
        return Response.json({ json: acted && taskDetail(acted) });
      }
      case "/rpc/threads/messages":
        chatReads.push({ path, spaceId: requested, input: sent });
        return Response.json({
          json: {
            threadId: chat.threadId,
            messages: chat.earlier.map((message) => ({
              ...message,
              createdAt: sentAt(message.seq),
            })),
            olderCursor: null,
          },
        });
      case "/rpc/threads/answer":
      case "/rpc/threads/answerToolQuestion":
        await chat.hold;
        if (chat.refuse)
          return Response.json(
            { json: { defined: false, ...chat.refuse } },
            { status: chat.refuse.status },
          );
        return Response.json({ json: { ok: true } });
      case "/rpc/threads/send":
        if (sent.clientNonce?.startsWith("t3:")) {
          await chat.hold;
          if (chat.refuse)
            return Response.json(
              { json: { defined: false, ...chat.refuse } },
              { status: chat.refuse.status },
            );
          // Rakazo keeps one message for each key.
          if (!chat.nonces.has(sent.clientNonce))
            chat.messages.push(said(100 + chat.nonces.size, "user", sent.text ?? ""));
          chat.nonces.add(sent.clientNonce);
          if (chat.lose) throw new TypeError("Failed to fetch");
          return Response.json({ json: { seq: 100 } });
        }
        await approvals.goAhead;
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
      case "/rpc/notifications/subscribe": {
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        return new Response(
          new ReadableStream<Uint8Array>({
            start: (stream) => {
              signals = stream;
              if (reach.state === "mute") return;
              if (reach.state === "listing nothing")
                heartbeat = setInterval(() => signal("heartbeat", stream), 20_000);
              // Rakazo opens every stream by saying that anything may have changed.
              for (const type of ["roster", "capabilities", "runs", "projects"]) signal(type);
              for (const type of ["deploymentModel", "preferences"])
                if (type !== neverAnnounced) signal(type);
            },
            cancel: () => clearInterval(heartbeat),
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      default:
        throw new Error("Unexpected request " + request.url);
    }
  });
  return {
    projects,
    bots,
    botStatus,
    computer,
    signal,
    reach,
    endStream: () => signals?.close(),
    accepts,
    controls,
    offerChange: (id: string, sequence: number) => {
      if (task) Object.assign(task, { phase: "changed", change: { id, sequence } });
    },
    signedIn,
    requests,
    creates,
    writes,
    chat,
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
  rakazo.access.projectsOff = true;
  await using screen = await render(<RakazoHome origin={origin} t3Models={noT3Models} />);
  const importRakazo = screen.getByRole("button", { name: "Import… rakazo" });
  await expect
    .element(screen.getByText("This account has no project access in this workspace."))
    .toBeVisible();
  rakazo.access.projectsOff = false;
  rakazo.signal("projects");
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
  const approveRevised = screen.getByRole("button", { name: "Approve plan v2" });
  await expect.element(approveRevised).toBeVisible();
  const reread = Promise.withResolvers<void>();
  rakazo.controls.holdLists = reread.promise;
  // Each approval makes Rakazo signal "projects", which starts another slow repository listing.
  const listing = Promise.withResolvers<void>();
  rakazo.controls.holdListing = listing.promise;
  await approveRevised.click();
  await expect.element(screen.getByText("Plan v2 is approved. Chief is starting…")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Approv/ })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("heading", { name: "Plan v2" })).toBeVisible();
  rakazo.signal("projects");
  reread.resolve();
  await expect.element(screen.getByText("Remote CI unavailable")).toBeVisible();
  await expect.element(screen.getByText(/Chief is starting/)).not.toBeInTheDocument();
  listing.resolve();
  await expect.element(screen.getByText("1 passed")).toBeVisible();
  const acceptReread = Promise.withResolvers<void>();
  rakazo.controls.holdLists = acceptReread.promise;
  await screen.getByRole("button", { name: "Accept on new branch" }).click();
  await expect.element(screen.getByRole("button", { name: /^Accept/ })).not.toBeInTheDocument();
  await expect.element(screen.getByText("1 passed")).toBeVisible();
  acceptReread.resolve();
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
  const botModel = { provider: "anthropic", modelId: "claude-opus-4-5" };
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    askedPhase: "new",
    botModel,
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
  const update = Promise.withResolvers<void>();
  rakazo.updates.hold = update.promise;
  await nextModel.click();
  await page.getByPlaceholder("Search models...").fill("default");
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("{Escape}");
  await expect
    .element(nextModel)
    .toHaveAccessibleName("Model for the next turn: Chief default · claude-opus-4-5");
  botModel.modelId = "claude-opus-4-6";
  rakazo.signal("roster");
  await expect
    .element(nextModel)
    .toHaveAccessibleName("Model for the next turn: Chief default · claude-opus-4-6");
  update.resolve();
  await expect.poll(() => rakazo.writes.length).toBe(2);
  expect(rakazo.writes[1]).toEqual({
    path: "/rpc/devWorkspace/tasks/update",
    spaceId: "home",
    input: { taskId: "task", modelProvider: null, modelId: null, thinkingLevel: null },
  });
});

it("shows the model Rakazo reports for a bot without its own, and leaves the choice to Rakazo", async () => {
  const names = (modelId: string | null) => ({
    provider: modelId && "openai-compatible",
    modelId,
  });
  const none = names(null);
  const reported: { chief: Record<string, unknown> | null } = { chief: null };
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    askedPhase: "new",
    botModel: none,
    reported,
  });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const askModel = screen.getByRole("button", { name: /^Model for Chief/ });
  const ask = screen.getByRole("button", { name: "Ask Chief" });
  await screen.getByRole("textbox", { name: "Ask Chief" }).fill("Why does the clock drift?");
  await vi.waitFor(() =>
    expect(rakazo.requests.map(({ path }) => path)).toContain("/rpc/notifications/subscribe"),
  );
  const reads = async (report: Record<string, unknown> | null, name: string, sendable: boolean) => {
    reported.chief = report;
    rakazo.signal("preferences");
    await expect.element(askModel).toHaveAccessibleName("Model for Chief: " + name);
    if (sendable) await expect.element(ask).not.toHaveAttribute("aria-disabled");
    else await expect.element(ask).toHaveAttribute("aria-disabled", "true");
  };
  await reads(null, "Choose model", false);
  await reads({ ...none, unconfirmed: none }, "Chief default (not confirmed)", true);
  await reads({ ...none, unconfirmed: names(gpt) }, "GPT-5.5 · Codex (not confirmed)", true);
  await askModel.click();
  await page.getByPlaceholder("Search models...").fill("default");
  await expect
    .element(page.getByRole("option", { name: /Chief default · GPT-5.5 · Codex/ }))
    .toHaveAccessibleName(/\(not confirmed\)/);
  await userEvent.keyboard("{Escape}");
  await reads(none, "Choose model", false);
  await reads(names("claudeAgent/retired"), "Chief default · retired · Claude", true);
  await reads(names(gpt), "Chief default · GPT-5.5 · Codex", true);

  const pick = async (model: string, picker = askModel) => {
    await picker.click();
    await page.getByPlaceholder("Search models...").fill(model);
    await userEvent.keyboard("{Enter}{Escape}");
  };
  await pick("opus");
  await expect.element(askModel).toHaveAccessibleName(/: Claude Opus 5.5 · Claude, Extra High$/);
  await pick("default");
  await expect.element(askModel).toHaveAccessibleName(/: Chief default · GPT-5.5 · Codex$/);
  rakazo.asks.end = "lost";
  rakazo.releaseTask();
  await ask.click();
  const tryAgain = screen.getByRole("button", { name: "Try again" });
  await expect.element(tryAgain).toBeVisible();
  reported.chief = names(opus);
  rakazo.signal("preferences");
  await expect
    .element(askModel)
    .toHaveAccessibleName("Model for Chief: Chief default · Claude Opus 5.5 · Claude");
  rakazo.asks.end = "created";
  rakazo.moveTask({ detail: { effectiveModel: names(opus) } });
  await tryAgain.click();

  const nextModel = screen.getByRole("button", { name: /^Model for the next turn/ });
  const next = (name: string) =>
    expect.element(nextModel).toHaveAccessibleName("Model for the next turn: " + name);
  await next("Chief default · Claude Opus 5.5 · Claude");
  expect(rakazo.writes).toHaveLength(2);
  expect(rakazo.writes[1]).toEqual(rakazo.writes[0]);
  expect(Object.keys(rakazo.writes[0]!.input)).not.toContain("modelId");
  const nextTurnReads = async (detail: Record<string, unknown>, name: string) => {
    rakazo.moveTask({ detail });
    rakazo.signal("runs");
    await next(name);
  };
  const saved = { modelProvider: "openai-compatible", modelId: opus, thinkingLevel: "max" };
  await nextTurnReads(
    { effectiveModel: { ...none, unconfirmed: names(opus) } },
    "Claude Opus 5.5 · Claude (not confirmed)",
  );
  await nextTurnReads({ effectiveModel: none }, "Choose model");
  await nextTurnReads(
    { ...saved, effectiveModel: none },
    "Claude Opus 5.5 · Claude · Max (Unavailable)",
  );
  await nextTurnReads({ ...saved, effectiveModel: names(opus) }, "Claude Opus 5.5 · Claude, Max");
  await nextTurnReads(
    { ...saved, effectiveModel: { provider: "anthropic", modelId: "claude-sonnet-4-5" } },
    "claude-sonnet-4-5",
  );
  await nextTurnReads({ ...saved, effectiveModel: names("codex/retired") }, "retired · Codex");
  await nextTurnReads(
    { ...saved, effectiveModel: { ...none, unconfirmed: none } },
    "Model not confirmed",
  );

  reported.chief = { ...none, unconfirmed: names(gpt) };
  rakazo.signal("preferences");
  await expect.element(askModel).toHaveAccessibleName(/GPT-5.5 · Codex \(not confirmed\)$/);
  const update = Promise.withResolvers<void>();
  rakazo.updates.hold = update.promise;
  await pick("default", nextModel);
  await next("GPT-5.5 · Codex (not confirmed)");
  rakazo.moveTask({ detail: { effectiveModel: reported.chief } });
  update.resolve();
  await expect.poll(() => rakazo.writes.at(-1)?.input.modelId).toBeNull();
  await next("GPT-5.5 · Codex (not confirmed)");

  // The default changes after a pick of it was lost, so the alert can't name what was picked.
  await nextTurnReads({ ...saved, effectiveModel: names(opus) }, "Claude Opus 5.5 · Claude, Max");
  rakazo.updates.lose = true;
  await pick("default", nextModel);
  const alert = screen.getByRole("alert");
  await expect.element(alert).toBeVisible();
  reported.chief = names(opus);
  rakazo.signal("preferences");
  await expect
    .element(askModel)
    .toHaveAccessibleName(/: Chief default · Claude Opus 5.5 · Claude$/);
  await expect
    .element(alert)
    .toHaveTextContent("Rakazo didn't answer. The next turn may not run on Chief's default model.");
  using toast = vi.spyOn(toastManager, "add");
  rakazo.updates.lose = false;
  rakazo.moveTask({ detail: { effectiveModel: names(opus) } });
  await tryAgain.click();
  await expect
    .poll(() => rakazo.requests.findLast(({ path }) => /tasks\/(get|update)$/.test(path))?.path)
    .toBe("/rpc/devWorkspace/tasks/get");
  await next("Chief default · Claude Opus 5.5 · Claude");
  expect(toast).not.toHaveBeenCalled();
});

it("never shows the default an earlier visit read while Rakazo may run another", async () => {
  const report = (modelId: string) => ({ provider: "openai-compatible", modelId });
  const reported = { chief: report(opus) as Record<string, unknown> };
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    botModel: { provider: null, modelId: null },
    reported,
  });
  const model = { name: /^Model for Chief/ };
  {
    await using left = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
    await left.getByRole("textbox", { name: "Ask Chief" }).fill("Fix the clock");
    await expect.element(left.getByRole("button", model)).toHaveAccessibleName(/Claude Opus 5.5/);
  }
  reported.chief = report(gpt);
  const listed = Promise.withResolvers<void>();
  rakazo.controls.holdListing = listed.promise;
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const ask = screen.getByRole("button", { name: "Ask Chief" });
  await expect
    .element(screen.getByRole("button", model))
    .toHaveAccessibleName("Model for Chief: Loading…");
  await expect.element(ask).toHaveAttribute("aria-disabled", "true");
  listed.resolve();
  await expect
    .element(screen.getByRole("button", model))
    .toHaveAccessibleName("Model for Chief: Chief default · GPT-5.5 · Codex");
  await expect.element(ask).not.toHaveAttribute("aria-disabled");

  const relisted = Promise.withResolvers<void>();
  rakazo.controls.holdListing = relisted.promise;
  const reads = () => rakazo.requests.filter(({ path }) => path.endsWith("/tasks/list")).length;
  const readsBefore = reads();
  rakazo.signal("projects");
  await expect.poll(reads).toBeGreaterThan(readsBefore);
  await expect.element(ask).not.toHaveAttribute("aria-disabled");
  rakazo.signal("preferences");
  await expect
    .element(screen.getByRole("button", model))
    .toHaveAccessibleName("Model for Chief: Loading…");
  relisted.resolve();
  await expect.element(ask).not.toHaveAttribute("aria-disabled");
});

it("keeps the reported default through an import, an ask, an approval and an acceptance until Rakazo signals a change", async () => {
  const report = (modelId: string) => ({ provider: "openai-compatible", modelId });
  const reported = { chief: report(opus) as Record<string, unknown> };
  const rakazo = serveRakazo({
    connections: [t3CodeConnection],
    botModel: { provider: null, modelId: null },
    reported,
  });
  rakazo.releaseCreate();
  rakazo.releaseTask();
  const listings = () =>
    rakazo.requests.filter(({ path }) => path.endsWith("/capabilities")).length;
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const button = (name: string) => screen.getByRole("button", { name });
  const model = screen.getByRole("button", { name: /^Model for Chief/ });
  const prompt = screen.getByRole("textbox", { name: "Ask Chief" });
  let defaultLeft = false;
  const watched = new MutationObserver(() => {
    defaultLeft ||= document.querySelector('[aria-label="Model for Chief: Loading…"]') !== null;
  });
  await button("Import… rakazo").click();
  expect(listings()).toBe(1);

  const listed = Promise.withResolvers<void>();
  rakazo.controls.holdListing = listed.promise;
  watched.observe(document.body, { attributes: true, childList: true, subtree: true });
  await button("Import project").click();
  await expect.element(model).toHaveAccessibleName(/Claude Opus 5.5/);
  await prompt.fill("Fix the clock");
  await button("Ask Chief").click();
  await button("Approve plan v1").click();
  await button("Accept on new branch").click();
  await expect.element(screen.getByText("Accepted", { exact: true }).first()).toBeVisible();
  await prompt.fill("Fix the bell");
  await expect.element(button("Ask Chief")).not.toHaveAttribute("aria-disabled");
  watched.disconnect();
  expect(defaultLeft).toBe(false);

  const loading = () => expect.element(model).toHaveAccessibleName("Model for Chief: Loading…");
  reported.chief = report(gpt);
  rakazo.signal("deploymentModel");
  await loading();
  await expect.element(button("Ask Chief")).toHaveAttribute("aria-disabled", "true");
  listed.resolve();
  await expect.element(model).toHaveAccessibleName(/GPT-5.5/);

  const relisted = Promise.withResolvers<void>();
  rakazo.controls.holdListing = relisted.promise;
  rakazo.signal("preferences");
  await loading();
  relisted.resolve();
  await expect.element(model).toHaveAccessibleName(/GPT-5.5/);

  rakazo.controls.holdListing = new Promise(() => {});
  using _silentStream = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
  window.dispatchEvent(new Event("focus"));
  await loading();
});

it.each([
  { when: "the stream falls silent", asleepFor: 0, happen: () => vi.advanceTimersByTime(30_000) },
  {
    when: "a focused desktop window wakes from sleep",
    asleepFor: 60_000,
    happen: () => window.dispatchEvent(new Event("test-resume")),
  },
  {
    when: "the network changes without going offline",
    asleepFor: 0,
    happen: () => window.dispatchEvent(new Event("online")),
  },
  {
    when: "a browser tab shows again after sleep",
    asleepFor: 60_000,
    happen: () => document.dispatchEvent(new Event("visibilitychange")),
  },
  {
    when: "the person asks in a browser that slept",
    asleepFor: 60_000,
    happen: (ask: HTMLElement) => ask.click(),
  },
])(
  "outdates the default and follows a new stream as soon as $when",
  async ({ asleepFor, happen }: { asleepFor: number; happen: (ask: HTMLElement) => unknown }) => {
    const report = (modelId: string) => ({ provider: "openai-compatible", modelId });
    const reported = { chief: report(opus) as Record<string, unknown> };
    const rakazo = serveRakazo({
      projectIn: ["home"],
      connections: [t3CodeConnection],
      botModel: { provider: null, modelId: null },
      reported,
    });
    using _bridge = stubGlobal("desktopBridge", {
      getClientSettings: async () => null,
      onSystemResume: (listener: () => void) => {
        window.addEventListener("test-resume", listener);
        return () => window.removeEventListener("test-resume", listener);
      },
    });
    const reads = (path: string) =>
      rakazo.requests.filter((request) => request.path.endsWith(path)).length;
    await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
    const model = screen.getByRole("button", { name: /^Model for Chief/ });
    const ask = screen.getByRole("button", { name: "Ask Chief" });
    await screen.getByRole("textbox", { name: "Ask Chief" }).fill("Fix the clock");
    await expect.element(model).toHaveAccessibleName(/Claude Opus 5.5/);
    await expect.element(ask).not.toHaveAttribute("aria-disabled");

    using _timers = fakeTimers();
    // The frame starts the stream's deadline on the fake clock.
    const listsBefore = reads("/tasks/list");
    rakazo.signal("roster");
    await expect.poll(() => reads("/tasks/list")).toBeGreaterThan(listsBefore);
    expect(reads("/notifications/subscribe")).toBe(1);

    reported.chief = report(gpt);
    const answered = Promise.withResolvers<void>();
    rakazo.controls.holdLists = answered.promise;
    vi.setSystemTime(Date.now() + asleepFor);
    happen(ask.element() as HTMLElement);
    await expect.element(model).toHaveAccessibleName("Model for Chief: Loading…");
    await expect.element(ask).toHaveAttribute("aria-disabled", "true");
    await expect.poll(() => reads("/notifications/subscribe")).toBe(2);
    answered.resolve();
    await expect.element(model).toHaveAccessibleName(/GPT-5.5/);
    await expect.element(ask).not.toHaveAttribute("aria-disabled");
    expect(reads("/notifications/subscribe")).toBe(2);
    expect(reads("/tasks/create")).toBe(0);
  },
);

it("shows the default once a stream has outlived an announcement that never comes, and not before", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    connections: [t3CodeConnection],
    botModel: { provider: null, modelId: null },
    reported: { chief: { provider: "openai-compatible", modelId: opus } },
    neverAnnounced: "preferences",
  });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const model = screen.getByRole("button", { name: /^Model for Chief/ });
  await expect.element(model).toHaveAccessibleName("Model for Chief: Loading…");
  using _later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 40_000);
  rakazo.signal("heartbeat");
  await expect.element(model).toHaveAccessibleName(/Claude Opus 5.5/);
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
  const nextModel = screen.getByRole("button", { name: /^Model for the next turn/ });
  await expect.element(nextModel).toHaveAccessibleName(/: Claude Opus 5.5 · Claude, Extra High$/);
  // This Rakazo reports no default, so only the page can tell that a saved model is off.
  rakazo.moveTask({ model: { provider: "openai-compatible", modelId: gpt, thinkingLevel: null } });
  rakazo.signal("runs");
  await expect.element(nextModel).toHaveAccessibleName(/: GPT-5.5 · Codex \(Unavailable\)$/);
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
  const answered = savedTask("answered", "Which file formats bytes?", {
    phase: "new",
    hasAnswer: true,
  });
  const rakazo = serveRakazo({
    projectIn: ["home"],
    savedTasks: [
      answered,
      savedTask("asked", "Why does the clock drift?", { phase: "new", hasAnswer: false }),
      savedTask("planned", "Round the clock", { phase: "plan_ready", hasAnswer: true }),
      savedTask("running", "Speed up the tests", { phase: "working", hasAnswer: true }),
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
  await prompt.fill("Only for rakazo");

  window.dispatchEvent(new Event("offline"));
  await expect.element(screen.getByText(/Rakazo disconnected/)).toBeVisible();
  // Rakazo lists the latest change first, so work elsewhere moves the open project down.
  rakazo.projects.unshift({ id: "home-t3code", spaceId: "home", repositoryKey: "t3code" });
  window.dispatchEvent(new Event("online"));
  await expect.element(screen.getByText(/Rakazo disconnected/)).not.toBeInTheDocument();
  await expect.element(project).toMatchTextContent("rakazo");
  await expect.element(prompt).toHaveValue("Only for rakazo");
  await expect.element(prompt).toHaveFocus();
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

async function confirmByKeyboard(dialog: Locator) {
  await expect.element(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
  await userEvent.keyboard("{Tab}{Enter}");
  await expect.element(dialog).not.toBeInTheDocument();
}

async function openTask(state: Partial<ServedTask>) {
  const task = savedTask("task", "Fix the clock", state);
  const rakazo = serveRakazo({ projectIn: ["home"], savedTasks: [task] });
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(await render(<RakazoHome origin={origin} t3Models={noT3Models} />));
  await screen.getByRole("button", { name: /Fix the clock/ }).click();
  await expect.element(screen.getByRole("heading", { name: "Fix the clock" })).toBeVisible();
  const opened = stack.move();
  return {
    rakazo,
    screen,
    task,
    button: (name: string | RegExp) => screen.getByRole("button", { name }),
    alertDialog: (name: string) => page.getByRole("alertdialog", { name }),
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

it("stops the run on screen once, never repeats a lost stop, and says what comes next", async () => {
  const run = { id: "first", status: "running", trigger: "user", error: null };
  await using page = await openTask({ phase: "working", run });
  const { rakazo, screen, task, button } = page;
  const reread = Promise.withResolvers<void>();
  rakazo.controls.holdReads = reread.promise;
  rakazo.controls.lose = true;
  await button("Stop run").click();
  const lost = screen.getByText(/this run may still be going/);
  await expect.element(lost).toBeVisible();
  await expect.element(button("Stop run")).toHaveAttribute("aria-disabled", "true");
  await button("Stop run").click({ force: true });
  task.run = { ...run, id: "second" };
  rakazo.signal("runs");
  reread.resolve();
  await expect.element(lost).not.toBeInTheDocument();
  await expect.element(button("Stop run")).not.toHaveAttribute("aria-disabled");
  expect(rakazo.writes).toHaveLength(1);
  rakazo.controls.lose = false;

  const answer = Promise.withResolvers<void>();
  rakazo.controls.hold = answer.promise;
  rakazo.controls.land = () => Object.assign(task, { phase: "stopped" });
  const composer = screen.getByRole("textbox", { name: "Message Chief" });
  await composer.fill("Keep the seconds.");
  await button("Stop run").click();
  await expect.element(button(/Stopping/)).toHaveAttribute("aria-disabled", "true");
  await button(/Stopping/).click({ force: true });
  await expect.element(button("Send")).toHaveAttribute("aria-disabled", "true");
  await composer.click();
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  answer.resolve();
  await expect
    .element(screen.getByText(/Chief has stopped\. Its work so far is kept/))
    .toBeVisible();
  await expect.element(button("Send")).not.toHaveAttribute("aria-disabled");
  await expect.element(button(/Stop run|Stopping/)).not.toBeInTheDocument();
  expect(rakazo.writes).toEqual([
    {
      path: "/rpc/threads/stop",
      spaceId: "home",
      input: { devTaskId: "task", expectedRunId: "first" },
    },
    {
      path: "/rpc/threads/stop",
      spaceId: "home",
      input: { devTaskId: "task", expectedRunId: "second" },
    },
  ]);
});

it("retries a failed run, and says why when Rakazo won't", async () => {
  const run = {
    id: "failed-run",
    status: "failed",
    trigger: "user",
    error: "The model provider is overloaded.",
    retryable: true,
  };
  await using page = await openTask({ phase: "failed", run });
  const { rakazo, screen, task, button } = page;
  await expect.element(screen.getByText(run.error)).toBeVisible();
  rakazo.controls.refuse = "This reply can no longer be retried.";
  await button("Retry run").click();
  await expect.element(screen.getByText(rakazo.controls.refuse)).toBeVisible();
  await expect.element(button("Retry run")).not.toHaveAttribute("aria-disabled");
  task.run = { ...run, id: "newer-run" };
  rakazo.signal("runs");
  await expect.element(screen.getByText(rakazo.controls.refuse)).not.toBeInTheDocument();
  rakazo.controls.refuse = null;
  rakazo.controls.land = () => Object.assign(task, { phase: "working", run: null });
  await button("Retry run").click();
  await expect.element(button("Stop run")).toBeVisible();
  await expect.element(button("Retry run")).not.toBeInTheDocument();
  await expect.element(screen.getByText(run.error)).not.toBeInTheDocument();
  await expect.element(button("Stop run")).not.toHaveAttribute("aria-disabled");
  await button("Stop run").click();
  await vi.waitFor(() => expect(rakazo.writes).toHaveLength(3));
  expect(rakazo.writes.map(({ input }) => input)).toEqual([
    { devTaskId: "task", runId: "failed-run" },
    { devTaskId: "task", runId: "newer-run" },
    { devTaskId: "task" },
  ]);
});

it("recovers an interrupted task three ways, and starts over only once confirmed", async () => {
  await using page = await openTask({
    phase: "interrupted",
    detail: {
      reconciliation: { driftDetected: true, interrupted: true, currentTreeDigest: "tree" },
    },
  });
  const { rakazo, screen, task, button, alertDialog } = page;
  await expect.element(screen.getByText("A write stopped partway.")).toBeVisible();
  await expect.element(button("Keep these edits")).toBeVisible();
  await expect.element(button("Run checks")).not.toBeInTheDocument();
  const dialog = alertDialog("Start over from main?");
  await button("Start over…").click();
  await expect.element(dialog.getByText(/worktree is discarded/)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  expect(rakazo.writes).toEqual([]);

  rakazo.controls.lose = true;
  await button("Resume").click();
  await expect.element(screen.getByText(/Rakazo didn't answer/)).toBeVisible();
  rakazo.controls.lose = false;
  rakazo.controls.land = () =>
    Object.assign(task, {
      phase: "drifted",
      version: 2,
      detail: {
        reconciliation: { driftDetected: true, interrupted: false, currentTreeDigest: "tree" },
      },
    });
  await button("Resume").click();
  await expect.element(screen.getByText("Files changed outside the agent.")).toBeVisible();
  await expect.element(button("Resume")).not.toBeInTheDocument();

  await button("Start over…").click();
  await expect.element(dialog).toBeVisible();
  task.version = 3;
  rakazo.signal("projects");
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(screen.getByText(/The task changed, so nothing was sent/)).toBeVisible();

  await button("Start over…").click();
  const confirm = dialog.getByRole("button", { name: "Start over" });
  await expect.element(confirm).not.toHaveAttribute("aria-disabled");
  task.phase = "working";
  rakazo.signal("runs");
  await expect.element(confirm).toHaveAttribute("aria-disabled", "true");
  await expect.element(dialog.getByText("Available when the current work ends.")).toBeVisible();
  await expect.element(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
  await userEvent.keyboard("{Tab}{Enter}");
  await expect.element(confirm).toHaveFocus();
  expect(rakazo.writes).toHaveLength(2);
  task.phase = "drifted";
  rakazo.signal("runs");
  await expect.element(confirm).not.toHaveAttribute("aria-disabled");

  task.version = 4;
  rakazo.controls.refuse = "This task has changed since you looked at it.";
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText(rakazo.controls.refuse)).toBeVisible();
  await expect.element(button("Start over…")).not.toHaveAttribute("aria-disabled");
  await button("Refresh").click();
  await expect.element(button("Start over…")).not.toHaveAttribute("aria-disabled");
  await expect.element(screen.getByText(rakazo.controls.refuse)).toBeVisible();

  const refusal = rakazo.controls.refuse;
  rakazo.controls.refuse = null;
  task.phase = "working";
  rakazo.signal("runs");
  await expect.element(screen.getByText(refusal)).not.toBeInTheDocument();
  task.phase = "drifted";
  rakazo.signal("runs");
  await expect.element(button("Start over…")).not.toHaveAttribute("aria-disabled");
  rakazo.controls.land = () => Object.assign(task, { phase: "new", version: 5, detail: {} });
  await button("Start over…").click();
  await confirmByKeyboard(dialog);
  await expect.element(button("Start over…")).not.toBeInTheDocument();
  const [lost, ...sent] = rakazo.writes.map(({ input }) => input);
  expect(lost).toMatchObject({ action: "clear_interruption", expectedVersion: 1 });
  const startOver = {
    taskId: "task",
    action: "reset_to_base",
    operationKey: "recover:reset_to_base:g1",
  };
  expect(sent).toEqual([
    lost,
    { ...startOver, expectedVersion: 3 },
    { ...startOver, expectedVersion: 4 },
  ]);
});

const unitPlan = {
  taskId: "task",
  version: 1,
  workspaceGeneration: 1,
  status: "approved",
  summary: "Round the clock to minutes",
  planSteps: [],
  writeScope: [],
  namedChecks: ["unit"],
};

it("runs and reruns the checks of the change on screen, and never shows a result on its replacement", async () => {
  const grants = [
    {
      planVersion: 1,
      workspaceGeneration: 1,
      operation: "workspace.check",
      status: "granted",
      grantedAt: sentAt(3),
    },
  ];
  await using page = await openTask({ detail: { plans: [unitPlan], grants, checks: [] } });
  const { rakazo, screen, task, button } = page;
  const finish = (minute: number, status: string, output: string) => () => {
    const receipt = {
      candidateId: "change",
      taskId: "task",
      workspaceGeneration: 1,
      checkName: "unit",
      commandSummary: "pnpm test",
      status,
      output,
      createdAt: `2026-12-20T00:0${minute}:00.000Z`,
    };
    task.detail = { ...task.detail, checks: [receipt] };
  };
  rakazo.controls.land = finish(1, "failed", "1 failed");
  await button("Run checks").click();
  await expect.element(screen.getByText("1 failed")).toBeVisible();
  rakazo.controls.land = finish(2, "passed", "1 passed");
  await button("Run unit again").click();
  await expect.element(screen.getByText("1 passed")).toBeVisible();
  // Rakazo lists only a task's latest checks, so an old result can leave the page.
  task.detail = { ...task.detail, checks: [] };
  await button("Refresh").click();
  rakazo.controls.land = finish(3, "passed", "2 passed");
  await button("Run checks").click();
  await expect.element(screen.getByText("2 passed")).toBeVisible();
  rakazo.controls.refuse = "Checks must target the active candidate.";
  await button("Run unit again").click();
  await expect.element(screen.getByText(rakazo.controls.refuse)).toBeVisible();
  await expect.element(button("Run unit again")).not.toHaveAttribute("aria-disabled");

  task.change = { id: "second", sequence: 2 };
  await button("Refresh").click();
  await expect.element(button("Run checks")).toBeVisible();
  await expect.element(screen.getByText("No checks yet")).toBeVisible();
  expect(screen.getByText("2 passed").query()).toBeNull();
  expect(screen.getByText(rakazo.controls.refuse).query()).toBeNull();
  const keys = rakazo.writes.map(({ input }) => input.operationKey);
  expect(new Set(keys).size).toBe(4);

  rakazo.writes.length = 0;
  rakazo.controls.refuse = null;
  const check = Promise.withResolvers<void>();
  rakazo.controls.hold = check.promise;
  await screen.getByRole("textbox", { name: "Message Chief" }).fill("Round the hours too.");
  await button("Run checks").click();
  await expect.element(button("Send")).toHaveAttribute("aria-disabled", "true");
  await button("Send").click({ force: true });
  check.resolve();
  await expect.element(button("Send")).not.toHaveAttribute("aria-disabled");
  await expect.element(button("Run checks")).not.toHaveAttribute("aria-disabled");
  const reply = Promise.withResolvers<void>();
  const reread = Promise.withResolvers<void>();
  rakazo.chat.hold = reply.promise;
  rakazo.controls.holdReads = reread.promise;
  await button("Send").click();
  await expect.element(button("Run checks")).toHaveAttribute("aria-disabled", "true");
  await expect.element(button("Accept on new branch")).not.toHaveAttribute("aria-disabled");
  reply.resolve();
  await expect.element(button(/Sending/)).not.toBeInTheDocument();
  await button("Run checks").click({ force: true });
  reread.resolve();
  await expect.element(button("Run checks")).not.toHaveAttribute("aria-disabled");
  expect(rakazo.writes.map(({ path }) => path)).toEqual([
    "/rpc/devWorkspace/checks/run",
    "/rpc/threads/send",
  ]);
});

it("undoes an acceptance only once confirmed, and says why when Rakazo leaves the branch", async () => {
  await using page = await openTask({ phase: "accepted" });
  const { rakazo, screen, task, button, alertDialog } = page;
  const dialog = alertDialog("Undo accepting this change?");
  await button("Undo acceptance").click();
  await expect.element(dialog.getByText(/deletes the branch rakazo\/fix-clock/)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  expect(rakazo.writes).toEqual([]);

  await button("Undo acceptance").click();
  await expect.element(dialog).toBeVisible();
  task.change = { id: "change", sequence: 1, acceptedAt: "2026-12-21T00:00:00.000Z" };
  rakazo.signal("projects");
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(screen.getByText(/The task changed, so nothing was sent/)).toBeVisible();
  expect(rakazo.writes).toEqual([]);

  rakazo.controls.refuse = 'Branch "rakazo/fix-clock" is checked out, so it was left in place.';
  await button("Undo acceptance").click();
  await confirmByKeyboard(dialog);
  await expect.element(screen.getByText(rakazo.controls.refuse)).toBeVisible();
  rakazo.controls.refuse = null;
  rakazo.controls.land = () => Object.assign(task, { phase: "verified", change: undefined });
  await button("Undo acceptance").click();
  await confirmByKeyboard(dialog);
  await expect.element(button("Accept on new branch")).toBeVisible();
  await expect.element(button("Undo acceptance")).not.toBeInTheDocument();
  const keys = rakazo.writes.map(({ input }) => input.operationKey);
  expect(new Set(keys).size).toBe(2);
  expect(rakazo.writes.map(({ input }) => input.expectedAcceptedAt)).toEqual([
    "2026-12-21T00:00:00.000Z",
    "2026-12-21T00:00:00.000Z",
  ]);
});

/** One saved task of Chief's in the home workspace. */
function savedTask(id: string, title: string, change: Partial<ServedTask>): ServedTask {
  return {
    id,
    title,
    projectId: "home-rakazo",
    botId: "home-chief",
    phase: "changed",
    version: 1,
    botModel: { provider: "openai-compatible", modelId: opus },
    model: { provider: null, modelId: null, thinkingLevel: null },
    ...change,
  };
}

it("shows a task's whole conversation beside its change, and never another chat's words", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    savedTasks: [savedTask("clock", "Fix the clock", {})],
  });
  rakazo.chat.earlier = [said(1, "user", "The clock is slow."), said(2, "bot", "I will look.")];
  rakazo.chat.messages = Array.from({ length: 30 }, (_, index) =>
    said(10 + index, index % 2 ? "bot" : "user", `Line ${index}\nand its detail`),
  );
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("button", { name: /^Fix the clock/ }).click();
  const log = screen.getByRole("log", { name: "Messages with Chief" });
  await expect.element(screen.getByText("Remote CI unavailable")).toBeVisible();
  await expect.element(log.getByText(/Line 29/)).toBeVisible();
  expect(rakazo.chatReads.map(({ path }) => path)).not.toContain("/rpc/threads/messages");
  await log.getByRole("button", { name: "Show older messages" }).click();
  await expect.element(log).toMatchTextContent(/You\s*The clock is slow\.\s*Chief\s*I will look\./);
  expect(rakazo.chatReads.at(-1)?.input).toEqual({ devTaskId: "clock", before: 10 });

  rakazo.chat.messages = [...rakazo.chat.messages.slice(1), said(40, "bot", "**All done.**")];
  rakazo.chat.run = { id: "run", status: "failed", error: "The model is out of credit" };
  rakazo.signal("runs");
  await expect.element(screen.getByText("The model is out of credit")).toBeVisible();
  await expect
    .element(log)
    .toMatchTextContent(/The clock is slow.*Line 0.*its detail\s*All done\.$/s);

  rakazo.chat.threadId = "other";
  rakazo.chat.messages = [said(50, "bot", "Somebody else's words")];
  rakazo.signal("runs");
  await expect.element(screen.getByText(/This conversation couldn't be read/)).toBeVisible();
  await expect.element(screen.getByText("Somebody else's words")).not.toBeInTheDocument();
});

it("sends a follow-up once, keeps each task's draft, and says when a task takes none", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    savedTasks: [
      savedTask("clock", "Fix the clock", {}),
      savedTask("tests", "Speed up the tests", { phase: "archived" }),
    ],
  });
  rakazo.chat.messages = [said(1, "user", "The clock is slow.")];
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  const clock = screen.getByRole("button", { name: /^Fix the clock/ });
  const composer = screen.getByRole("textbox", { name: "Message Chief" });
  await clock.click();
  await composer.fill("Keep the seconds.");
  rakazo.chat.messages.push(said(2, "bot", "Rounded to minutes."));
  rakazo.signal("runs");
  await expect.element(screen.getByText("Rounded to minutes.")).toBeVisible();
  await expect.element(composer).toHaveValue("Keep the seconds.");
  await expect.element(composer).toHaveFocus();

  await screen.getByRole("button", { name: /^Speed up the tests/ }).click();
  await expect.element(screen.getByText(/This task is archived/)).toBeVisible();
  await expect.element(composer).toHaveValue("");
  await clock.click();
  await expect.element(composer).toHaveValue("Keep the seconds.");

  rakazo.chat.lose = true;
  await composer.click();
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  await expect.element(screen.getByText(/A retry won't send it twice/)).toBeVisible();
  await expect.element(composer).toHaveValue("Keep the seconds.");
  rakazo.chat.lose = false;
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect.element(composer).toHaveValue("");
  await expect
    .element(screen.getByRole("log"))
    .toMatchTextContent(/Rounded to minutes\.\s*You\s*Keep the seconds\.$/);
  expect(rakazo.writes).toHaveLength(2);
  expect(rakazo.writes[1]).toEqual(rakazo.writes[0]);
  expect(rakazo.writes[0]).toMatchObject({
    path: "/rpc/threads/send",
    spaceId: "home",
    input: { devTaskId: "clock", expectedThreadId: "thread", text: "Keep the seconds." },
  });

  const reply = Promise.withResolvers<void>();
  rakazo.chat.hold = reply.promise;
  rakazo.chat.refuse = { code: "CONFLICT", status: 409, message: "Another chat is open" };
  await composer.fill("Drop the seconds.");
  await screen.getByRole("button", { name: "Send" }).click();
  await screen.getByRole("button", { name: /^Speed up the tests/ }).click();
  await expect.element(composer).toHaveValue("");
  await clock.click();
  await expect.element(screen.getByRole("button", { name: /Sending…$/ })).toBeVisible();
  await expect.element(screen.getByText(/Rakazo didn't answer/)).not.toBeInTheDocument();
  await screen.getByRole("button", { name: /^Speed up the tests/ }).click();
  await expect.element(composer).toHaveValue("");
  reply.resolve();
  await clock.click();
  await expect.element(screen.getByText("Another chat is open")).toBeVisible();
  await expect.element(composer).toHaveValue("Drop the seconds.");
});

it("answers a bot's question in the person's words or its choices, and keeps a refused answer", async () => {
  const rakazo = serveRakazo({
    projectIn: ["home"],
    savedTasks: [savedTask("clock", "Fix the clock", { phase: "asking" })],
  });
  const question = {
    kind: "ask",
    text: "Which clock?",
    status: "pending",
    actions: [
      { id: "choice-1", label: "The one in the header" },
      { id: "choice-2", label: "The one in the footer" },
    ],
  };
  const asked = { id: "question", seq: 2, role: "bot", runId: "run", blocks: [question] };
  const form = {
    id: "form",
    seq: 3,
    role: "bot",
    runId: "tool",
    blocks: [
      {
        kind: "tool_question",
        status: "pending",
        question: {
          source: "Calendar",
          message: "How long is the meeting?",
          fields: [
            { name: "minutes", label: "Minutes", type: "number", integer: true, required: true },
          ],
        },
      },
    ],
  };
  rakazo.chat.messages = [said(1, "user", "Fix it."), asked, form];
  rakazo.chat.activeRuns = [
    { id: "run", status: "waiting_input" },
    { id: "tool", status: "running" },
  ];
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("button", { name: /^Fix the clock/ }).click();
  const words = screen.getByRole("textbox", { name: "Your answer" });
  await words.fill("Both of them");
  rakazo.chat.refuse = {
    code: "CONFLICT",
    status: 409,
    message: "This prompt is no longer awaiting an answer",
  };
  await screen.getByRole("button", { name: "Answer" }).click();
  await expect.element(screen.getByText(rakazo.chat.refuse.message)).toBeVisible();
  await expect.element(words).toHaveValue("Both of them");

  rakazo.chat.refuse = null;
  const reply = Promise.withResolvers<void>();
  rakazo.chat.hold = reply.promise;
  await screen.getByRole("button", { name: "The one in the footer" }).click();
  await screen.getByRole("spinbutton", { name: "Minutes" }).fill("30");
  await screen.getByRole("button", { name: "Accept" }).click();
  await expect.poll(() => rakazo.writes).toHaveLength(3);
  reply.resolve();
  await expect.element(words).not.toBeInTheDocument();
  await expect.element(screen.getByRole("spinbutton")).not.toBeInTheDocument();
  await expect.element(screen.getByRole("textbox", { name: "Message Chief" })).toHaveFocus();
  const task = { devTaskId: "clock", expectedThreadId: "thread" };
  const answer = { ...task, runId: "run", messageId: "question" };
  expect(rakazo.writes.map(({ path, input }) => [path, input])).toEqual([
    ["/rpc/threads/answer", { ...answer, answer: "Both of them" }],
    ["/rpc/threads/answer", { ...answer, answer: "choice-2" }],
    [
      "/rpc/threads/answerToolQuestion",
      { devTaskId: "clock", messageId: "form", action: "accept", values: { minutes: 30 } },
    ],
  ]);

  rakazo.chat.messages[1] = {
    ...asked,
    blocks: [{ ...question, status: "answered", answer: "choice-2" }],
  };
  rakazo.signal("runs");
  await expect.element(screen.getByText("Answered: The one in the footer")).toBeVisible();
});

it("approves a draft plan beside an open question, and keeps the answer being typed", async () => {
  const task = savedTask("clock", "Fix the clock", { phase: "asking" });
  const [plan] = taskDetail(task).plans;
  const draft = { plans: [{ ...plan, status: "draft" }] };
  task.detail = draft;
  const rakazo = serveRakazo({ projectIn: ["home"], savedTasks: [task] });
  const question = { kind: "ask", text: "Approve plan v1?", status: "pending" };
  rakazo.chat.messages = [
    said(1, "user", "Fix it."),
    { id: "question", seq: 2, role: "bot", runId: "run", blocks: [question] },
  ];
  rakazo.chat.activeRuns = [{ id: "run", status: "waiting_input" }];
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("button", { name: /^Fix the clock/ }).click();
  const words = screen.getByRole("textbox", { name: "Your answer" });
  const approve = screen.getByRole("button", { name: "Approve plan v1" });
  await expect.element(words).toBeVisible();
  await expect.element(approve).not.toBeInTheDocument();

  task.detail = { ...draft, planApprovableWhileAsking: true };
  rakazo.signal("projects");
  await expect.element(approve).toBeVisible();
  await words.fill("Yes, and keep");
  const typedIn = words.element();
  // An answer resumes the bot, so an approval that follows it needs the go-ahead this one lacks.
  const refused = Promise.withResolvers<void>();
  rakazo.chat.hold = refused.promise;
  rakazo.chat.refuse = { code: "CONFLICT", status: 409, message: "Try again later" };
  await screen.getByRole("button", { name: "Answer" }).click();
  await expect.element(approve).toHaveAttribute("aria-disabled", "true");
  refused.resolve();
  await expect.element(screen.getByText("Try again later")).toBeVisible();
  await expect.element(approve).not.toHaveAttribute("aria-disabled");
  rakazo.chat.refuse = null;
  const readFromBeforeApproval = Promise.withResolvers<void>();
  rakazo.controls.holdLists = readFromBeforeApproval.promise;
  await approve.click();
  const answerNext = screen.getByText(
    "Plan v1 is approved. Chief still needs your answer to go on.",
  );
  await expect.element(answerNext).toBeVisible();
  const readsBefore = rakazo.chatReads.length;
  readFromBeforeApproval.resolve();
  await expect.poll(() => rakazo.chatReads.length).toBeGreaterThan(readsBefore);
  await expect.element(answerNext).toBeVisible();
  await expect.element(approve).not.toBeInTheDocument();
  task.detail = {
    plans: [{ ...plan, summary: "Read after the approval" }],
    grants: [writeGrant],
  };
  await screen.getByRole("button", { name: "Refresh" }).click();
  await expect.element(screen.getByText("Read after the approval")).toBeVisible();
  await expect.element(answerNext).toBeVisible();
  await expect.element(screen.getByRole("log")).toMatchTextContent(/You approved plan v1$/);
  await expect.element(words).toHaveValue("Yes, and keep");
  expect(words.element()).toBe(typedIn);

  await words.click();
  await userEvent.keyboard("{End} the seconds{Control>}{Enter}{/Control}");
  await expect.element(words).not.toBeInTheDocument();
  await expect.element(answerNext).not.toBeInTheDocument();
  await expect.element(screen.getByText("Plan v1 is approved. Chief is starting…")).toBeVisible();
  await expect.element(screen.getByText("Waiting for input")).not.toBeInTheDocument();
  expect(rakazo.writes.map(({ path, input }) => [path, input.answer])).toEqual([
    ["/rpc/threads/answer", "Yes, and keep"],
    ["/rpc/devWorkspace/plans/approve", undefined],
    ["/rpc/threads/answer", "Yes, and keep the seconds"],
  ]);
});

/** Chief saved a draft plan and asked a question in one turn, so an answer or a message resumes it. */
function servePlanBesideQuestion() {
  const task = savedTask("clock", "Fix the clock", { phase: "asking" });
  const [plan] = taskDetail(task).plans;
  task.detail = { plans: [{ ...plan, status: "draft" }], planApprovableWhileAsking: true };
  const rakazo = serveRakazo({ projectIn: ["home"], savedTasks: [task] });
  const question = { kind: "ask", text: "Round it down?", status: "pending" };
  rakazo.chat.messages = [
    said(1, "user", "Fix it."),
    { id: "question", seq: 2, role: "bot", runId: "run", blocks: [question] },
  ];
  rakazo.chat.activeRuns = [{ id: "run", status: "waiting_input" }];
  return rakazo;
}

it("holds an answer back while an approval beside its question is on its way", async () => {
  const rakazo = servePlanBesideQuestion();
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("button", { name: /^Fix the clock/ }).click();
  const words = screen.getByRole("textbox", { name: "Your answer" });
  const answer = screen.getByRole("button", { name: "Answer" });
  await words.fill("Yes");
  const lost = Promise.withResolvers<void>();
  Object.assign(rakazo.approvals, { hold: lost.promise, lose: true });
  await screen.getByRole("button", { name: "Approve plan v1" }).click();
  await expect.element(answer).toHaveAttribute("aria-disabled", "true");
  await expect.element(screen.getByText("Available when the current work ends.")).toBeVisible();
  await words.click();
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  lost.resolve();
  await expect.element(answer).not.toHaveAttribute("aria-disabled");
  expect(rakazo.writes.map(({ path }) => path)).toEqual(["/rpc/devWorkspace/plans/approve"]);

  const landed = Promise.withResolvers<void>();
  Object.assign(rakazo.approvals, { hold: landed.promise, lose: false });
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect.element(answer).toHaveAttribute("aria-disabled", "true");
  landed.resolve();
  await expect.element(screen.getByText(/still needs your answer to go on/)).toBeVisible();
  await expect.element(answer).not.toHaveAttribute("aria-disabled");
});

it("holds a message back while an approval beside a question is on its way, also after leaving the page", async () => {
  const rakazo = servePlanBesideQuestion();
  const refused = Promise.withResolvers<void>();
  Object.assign(rakazo.approvals, { hold: refused.promise, refuse: "Another approval is open" });
  {
    await using left = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
    await left.getByRole("button", { name: /^Fix the clock/ }).click();
    await left.getByRole("textbox", { name: "Message Chief" }).fill("Yes");
    await left.getByRole("button", { name: "Approve plan v1" }).click();
    await expect
      .element(left.getByRole("button", { name: "Send" }))
      .toHaveAttribute("aria-disabled", "true");
  }
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("button", { name: /^Fix the clock/ }).click();
  const send = screen.getByRole("button", { name: "Send" });
  await expect.element(send).toHaveAttribute("aria-disabled", "true");
  await expect
    .element(screen.getByRole("button", { name: "Approve plan v1" }))
    .toHaveAttribute("aria-disabled", "true");
  refused.resolve();
  await expect.element(send).not.toHaveAttribute("aria-disabled");
  expect(rakazo.writes.map(({ path }) => path)).toEqual(["/rpc/devWorkspace/plans/approve"]);
});

it("holds an approval and an answer back from a message until the page has read it", async () => {
  const rakazo = servePlanBesideQuestion();
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("button", { name: /^Fix the clock/ }).click();
  const approve = screen.getByRole("button", { name: "Approve plan v1" });
  const answer = screen.getByRole("button", { name: "Answer" });
  const send = screen.getByRole("button", { name: "Send" });
  await screen.getByRole("textbox", { name: "Your answer" }).fill("Yes");
  await screen.getByRole("textbox", { name: "Message Chief" }).fill("Round it up.");
  const refused = Promise.withResolvers<void>();
  Object.assign(rakazo.chat, {
    hold: refused.promise,
    refuse: { code: "CONFLICT", status: 409, message: "Try again later" },
  });
  await send.click();
  await expect.element(approve).toHaveAttribute("aria-disabled", "true");
  await expect.element(answer).toHaveAttribute("aria-disabled", "true");
  refused.resolve();
  await expect.element(approve).not.toHaveAttribute("aria-disabled");
  await expect.element(answer).not.toHaveAttribute("aria-disabled");

  const read = Promise.withResolvers<void>();
  rakazo.controls.holdLists = read.promise;
  rakazo.chat.refuse = null;
  await send.click();
  await expect.element(screen.getByRole("textbox", { name: "Message Chief" })).toHaveValue("");
  await expect.element(approve).toHaveAttribute("aria-disabled", "true");
  read.resolve();
  await expect.element(screen.getByText("Round it up.")).toBeVisible();
  await expect.element(approve).not.toHaveAttribute("aria-disabled");
});

it("says the bot is starting, never that it stopped, until a read shows what the go-ahead did", async () => {
  await using page = await openTask({ phase: "plan_ready" });
  const { rakazo, screen, task, button } = page;
  const starting = screen.getByText("Plan v1 is approved. Chief is starting…");
  const stopped = screen.getByText(/^Chief has stopped/);
  let stopShown = false;
  const watched = new MutationObserver(() => {
    stopShown ||= /stopped/i.test(document.body.textContent);
  });
  watched.observe(document.body, { childList: true, characterData: true, subtree: true });
  const lost = Promise.withResolvers<void>();
  rakazo.approvals.goAhead = lost.promise;
  await button("Approve plan v1").click();
  await expect.poll(() => rakazo.writes.at(-1)?.path).toBe("/rpc/threads/send");
  task.phase = "stopped";
  task.detail = { grants: [writeGrant] };
  const detailRead = Promise.withResolvers<void>();
  rakazo.controls.holdReads = detailRead.promise;
  rakazo.signal("projects");
  await expect.element(button(/^Fix the clock/)).toMatchTextContent(/Starting/);
  detailRead.resolve();
  await expect.element(starting).toBeVisible();
  watched.disconnect();
  expect(stopShown).toBe(false);

  lost.reject(new TypeError("Failed to fetch"));
  await expect.element(screen.getByText(/Rakazo didn't answer/)).toBeVisible();
  await expect.element(stopped).toBeVisible();
  await expect.element(starting).not.toBeInTheDocument();

  rakazo.approvals.goAhead = null;
  const read = Promise.withResolvers<void>();
  rakazo.controls.holdLists = read.promise;
  const requestsBefore = rakazo.requests.length;
  await button("Try again").click();
  await expect
    .poll(() => rakazo.requests.slice(requestsBefore).map(({ path }) => path))
    .toContain("/rpc/devWorkspace/tasks/list");
  await expect.element(starting).toBeVisible();
  await expect.element(stopped).not.toBeInTheDocument();
  await expect.element(button("Try again")).not.toBeInTheDocument();

  task.phase = "working";
  read.resolve();
  await expect.element(button("Stop run")).toBeVisible();
  await expect.element(starting).not.toBeInTheDocument();
  task.phase = "stopped";
  rakazo.signal("runs");
  await expect.element(stopped).toBeVisible();
  await expect.element(starting).not.toBeInTheDocument();
});

it("says the bot stopped once its chat shows the go-ahead, even if Rakazo never answers it", async () => {
  await using page = await openTask({ phase: "plan_ready" });
  const { rakazo, screen, task, button } = page;
  rakazo.approvals.goAhead = new Promise(() => {});
  await button("Approve plan v1").click();
  await expect.poll(() => rakazo.writes.at(-1)?.path).toBe("/rpc/threads/send");
  task.phase = "stopped";
  task.detail = { grants: [writeGrant] };
  const goAhead = String(rakazo.writes.at(-1)?.input.text);
  rakazo.chat.messages = [said(1, "user", "Why does it drift?"), said(3, "user", goAhead)];
  rakazo.signal("runs");
  await expect.element(screen.getByText(/^Chief has stopped/)).toBeVisible();
  await expect.element(button(/^Fix the clock/)).toMatchTextContent(/Stopped/);
  await expect.element(screen.getByText(/Chief is starting/)).not.toBeInTheDocument();
  await expect.element(button(/Approv/)).not.toBeInTheDocument();
});

it("offers a revised plan for approval beside the change it would replace", async () => {
  const revised = savedTask("clock", "Fix the clock", {
    phase: "plan_ready",
    planVersion: 2,
    revised: true,
  });
  const rakazo = serveRakazo({ projectIn: ["home"], savedTasks: [revised] });
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("button", { name: /^Fix the clock/ }).click();
  await expect.element(screen.getByRole("heading", { name: "Plan v2" })).toBeVisible();
  await expect.element(screen.getByText("Round the clock to minutes")).toBeVisible();
  await expect.element(screen.getByText("+export const minutes = 1;")).toBeVisible();
  await screen.getByRole("button", { name: "Approve plan v2" }).click();
  await expect
    .poll(() => rakazo.writes.map(({ path }) => path))
    .toEqual(["/rpc/devWorkspace/plans/approve", "/rpc/threads/send"]);
  expect(rakazo.writes[0]?.input).toMatchObject({ taskId: "clock", planVersion: 2 });

  revised.phase = "changed";
  const grant = {
    workspaceGeneration: 1,
    operation: "workspace.write",
    status: "granted",
    grantedAt: sentAt(0),
  };
  revised.detail = { grants: [{ ...grant, planVersion: 2 }] };
  const words = "is approved. Continue implementing the approved plan.";
  rakazo.chat.messages = [said(1, "user", `Plan v2 ${words}`), said(2, "user", `Plan v3 ${words}`)];
  rakazo.signal("projects");
  await expect.element(screen.getByRole("heading", { name: "Plan v2" })).not.toBeInTheDocument();
  await expect.element(screen.getByText("+export const minutes = 1;")).toBeVisible();
  await expect
    .element(screen.getByRole("log"))
    .toMatchTextContent(/^You approved plan v2\s*You\s*Plan v3 is approved\./);
});

const retrying = "Rakazo disconnected. Trying again…";

it("keeps the open task and every draft while Rakazo restarts, and comes back by itself", async () => {
  const task = savedTask("clock", "Fix the clock", { phase: "asking" });
  const [plan] = taskDetail(task).plans;
  task.detail = { plans: [{ ...plan, status: "draft" }], planApprovableWhileAsking: true };
  const reported = { chief: { provider: "openai-compatible", modelId: opus } };
  const rakazo = serveRakazo({
    projectIn: ["home"],
    savedTasks: [task],
    connections: [t3CodeConnection],
    botModel: { provider: null, modelId: null },
    reported,
  });
  const question = { kind: "ask", text: "Round it down?", status: "pending" };
  rakazo.chat.messages = [
    said(1, "user", "Fix it."),
    { id: "question", seq: 2, role: "bot", runId: "run", blocks: [question] },
  ];
  rakazo.chat.activeRuns = [{ id: "run", status: "waiting_input" }];
  await using screen = await render(<RakazoHome origin={origin} t3Models={t3Models} />);
  await screen.getByRole("button", { name: /^Fix the clock/ }).click();
  const drafts = [
    { field: screen.getByRole("textbox", { name: "Ask Chief" }), words: "Fix the bell" },
    { field: screen.getByRole("textbox", { name: "Your answer" }), words: "Yes, down" },
    { field: screen.getByRole("textbox", { name: "Message Chief" }), words: "And the hands" },
  ];
  for (const { field, words } of drafts) await field.fill(words);
  const actions = ["Ask Chief", "Approve plan v1", "Answer", "Send"].map((name) =>
    screen.getByRole("button", { name }),
  );
  for (const action of actions) await expect.element(action).not.toHaveAttribute("aria-disabled");
  const typedIn = drafts.map(({ field }) => field.element());

  using _timers = fakeTimers();
  rakazo.reach.state = "refusing";
  rakazo.endStream();
  await expect.element(screen.getByText(retrying)).toBeVisible();
  await expect.element(screen.getByText(/^Last read: /)).toBeVisible();
  await expect.element(screen.getByText("Round it down?")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /^Model for Chief/ }))
    .toHaveAccessibleName("Model for Chief: Loading…");
  await expect
    .element(screen.getByRole("button", { name: /^Model for the next turn/ }))
    .toHaveAccessibleName("Model for the next turn: Loading…");
  for (const { field } of drafts) {
    await field.click();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
  }
  for (const action of actions) {
    await expect.element(action).toHaveAttribute("aria-disabled", "true");
    await action.click({ force: true });
  }
  await vi.advanceTimersByTimeAsync(7_000);
  await expect.element(screen.getByText(retrying)).toBeVisible();

  const reread = Promise.withResolvers<void>();
  rakazo.controls.holdReads = reread.promise;
  const taskReads = () =>
    rakazo.requests.filter(({ path }) => path === "/rpc/devWorkspace/tasks/get").length;
  const readsBefore = taskReads();
  rakazo.reach.state = "up";
  await vi.advanceTimersByTimeAsync(16_000);
  await expect.poll(taskReads).toBeGreaterThan(readsBefore);
  await expect
    .element(screen.getByRole("button", { name: /^Model for the next turn/ }))
    .toHaveAccessibleName("Model for the next turn: Loading…");
  for (const action of actions)
    await expect.element(action).toHaveAttribute("aria-disabled", "true");
  await expect.element(screen.getByText(retrying)).toBeVisible();
  reread.resolve();
  await expect.element(screen.getByText(retrying)).not.toBeInTheDocument();
  for (const action of actions) await expect.element(action).not.toHaveAttribute("aria-disabled");
  for (const { field, words } of drafts) await expect.element(field).toHaveValue(words);
  expect(drafts.map(({ field }) => field.element())).toEqual(typedIn);
  expect(rakazo.writes).toEqual([]);
});

async function pass(seconds: number) {
  for (let second = 0; second < seconds; second++) await vi.advanceTimersByTimeAsync(1_000);
}

function attemptsOn(rakazo: ReturnType<typeof serveRakazo>) {
  return rakazo.requests.filter(({ path }) => path === "/rpc/me").map(({ at }) => at);
}

function expectGrowingWaits(attempts: ReadonlyArray<number>, lostAt: number, answerTime: number) {
  // React starts an attempt up to two of these one-second steps after its timer fires.
  const lag = 3_000;
  const [first = Infinity, ...later] = attempts;
  expect(first - lostAt).toBeLessThan(250 + lag);
  const waits = later.map((at, index) => at - [first, ...later][index]! - answerTime);
  expect(waits.length).toBeGreaterThanOrEqual(7);
  for (const [index, wait] of waits.entries()) {
    const longest = Math.min(300_000, 4_000 * 2 ** index);
    expect(wait).toBeGreaterThanOrEqual(longest / 2 - lag);
    expect(wait).toBeLessThan(longest + lag);
  }
}

it.each([
  { how: "refuses every call", state: "refusing" as const, answerTime: 0 },
  { how: "never answers", state: "hanging" as const, answerTime: 30_000 },
  { how: "never lists its projects", state: "listing nothing" as const, answerTime: 30_000 },
])(
  "tries a Rakazo that $how less and less often, and never while the browser is offline",
  async ({ state, answerTime }) => {
    const run = { id: "first", status: "running", trigger: "user", error: null };
    await using page = await openTask({ phase: "working", run });
    const { rakazo, screen, button } = page;
    await screen.getByRole("textbox", { name: "Message Chief" }).fill("Keep the seconds.");
    const lost = Promise.withResolvers<void>();
    Object.assign(rakazo.chat, { hold: lost.promise, lose: true });
    await button("Send").click();
    await expect.element(button(/Sending/)).toBeVisible();

    using _timers = fakeTimers();
    const attempts = () => attemptsOn(rakazo);
    const showPageAgain = () => document.dispatchEvent(new Event("visibilitychange"));
    const attemptsBefore = attempts().length;
    const lostAt = fakeNow();
    rakazo.reach.state = state;
    rakazo.endStream();
    lost.resolve();
    await expect.element(screen.getByText(retrying)).toBeVisible();
    await expect.element(screen.getByText(/A retry won't send it twice/)).toBeVisible();
    await expect.element(button("Try again")).toHaveAttribute("aria-disabled", "true");
    await expect.element(button("Stop run")).toHaveAttribute("aria-disabled", "true");

    await pass(1_200);
    expectGrowingWaits(attempts().slice(attemptsBefore), lostAt, answerTime);

    const wokenAt = fakeNow();
    showPageAgain();
    await expect.poll(() => attempts().at(-1)).toBeGreaterThanOrEqual(wokenAt);
    const woken = attempts().length;
    await pass(4 + answerTime / 1_000);
    expect(attempts().length).toBeGreaterThan(woken);

    window.dispatchEvent(new Event("offline"));
    await expect.element(screen.getByText(/Check your connection and refresh/)).toBeVisible();
    await expect.element(screen.getByRole("heading", { name: "Fix the clock" })).toBeVisible();
    const parked = rakazo.requests.length;
    await pass(400);
    expect(rakazo.requests).toHaveLength(parked);

    rakazo.reach.state = "up";
    rakazo.chat.lose = false;
    window.dispatchEvent(new Event("online"));
    await expect.element(screen.getByText(/Rakazo disconnected/)).not.toBeInTheDocument();
    await expect.element(button("Stop run")).not.toHaveAttribute("aria-disabled");
    await expect.element(screen.getByRole("log")).toMatchTextContent(/Keep the seconds\.$/);
    await button("Try again").click();
    await expect.element(screen.getByRole("textbox", { name: "Message Chief" })).toHaveValue("");
    const sent = rakazo.writes.map(({ input }) => input.clientNonce);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
  },
);

it("stops trying once Rakazo says the person is signed out", async () => {
  await using page = await openTask({});
  const { rakazo, screen } = page;
  using _timers = fakeTimers();
  rakazo.signedIn.as = null;
  rakazo.endStream();
  await expect.element(screen.getByText(retrying)).toBeVisible();
  await vi.advanceTimersByTimeAsync(1_000);
  await expect.element(screen.getByRole("link", { name: "Sign in to Rakazo" })).toBeVisible();
  const requestsBefore = rakazo.requests.length;
  await vi.advanceTimersByTimeAsync(900_000);
  expect(rakazo.requests).toHaveLength(requestsBefore);
});

it("tries less and less often while Rakazo answers every read but its stream says nothing", async () => {
  await using page = await openTask({});
  const { rakazo } = page;
  using _timers = fakeTimers();
  const attemptsBefore = attemptsOn(rakazo).length;
  const lostAt = fakeNow();
  rakazo.reach.state = "mute";
  rakazo.endStream();
  await pass(1_200);
  expectGrowingWaits(attemptsOn(rakazo).slice(attemptsBefore), lostAt, 30_000);
});

it("offers a lost acceptance again only while Rakazo still offers that change", async () => {
  await using page = await openTask({
    planVersion: 1,
    change: { id: "change", sequence: 1, planVersion: 1 },
  });
  const { rakazo, screen, task, button } = page;
  rakazo.accepts.lose = true;
  await button("Accept on new branch").click();
  await expect.element(button("Try again")).toBeVisible();

  const reread = Promise.withResolvers<void>();
  rakazo.controls.holdReads = reread.promise;
  Object.assign(task, { phase: "stopped", revised: true, planVersion: 2 });
  task.detail = { grants: [{ ...writeGrant, planVersion: 2 }] };
  rakazo.signal("projects");
  await expect.element(button("Try again")).toHaveAttribute("aria-disabled", "true");
  reread.resolve();
  await expect
    .element(screen.getByText("Rakazo didn't answer. This change may not be accepted."))
    .toBeVisible();
  await expect.element(button(/Try again|Accept on new branch/)).not.toBeInTheDocument();

  Object.assign(task, { phase: "changed", planVersion: 1, detail: undefined });
  rakazo.signal("projects");
  await button("Try again").click();
  const accepts = () => rakazo.writes.map(({ input }) => input.operationKey);
  await expect.poll(accepts).toHaveLength(2);
  expect(accepts()[1]).toBe(accepts()[0]);
});
