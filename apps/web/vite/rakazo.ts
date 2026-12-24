// oxlint-disable effecttsgo/node-builtin-import -- Vite's Connect middleware streams the HTTP response, including server-sent events.
import * as NodeHttp from "node:http";
import type { Plugin } from "vite-plus";

const taskChat = "/rpc/threads/get";
const olderMessages = "/rpc/threads/messages";
const sendMessage = "/rpc/threads/send";
const answerPrompt = "/rpc/threads/answer";
const answerForm = "/rpc/threads/answerToolQuestion";
const switchModel = "/rpc/devWorkspace/tasks/update";
const stopRun = "/rpc/threads/stop";
const retryRun = "/rpc/threads/retry";
const recoverTask = "/rpc/devWorkspace/workspace/recover";
const undoAccept = "/rpc/devWorkspace/candidates/undoAccept";
const mustNameWorkspace = new Set([
  "/rpc/computer/status",
  taskChat,
  olderMessages,
  answerPrompt,
  answerForm,
  "/rpc/devWorkspace/projects/create",
  "/rpc/devWorkspace/tasks/create",
  "/rpc/devWorkspace/plans/approve",
  "/rpc/devWorkspace/candidates/accept",
  undoAccept,
  "/rpc/devWorkspace/checks/run",
  recoverTask,
  sendMessage,
  switchModel,
  stopRun,
  retryRun,
]);
// These reach a whole chat or task, so the relay reads what they ask for first.
const inspected = new Set([
  taskChat,
  olderMessages,
  sendMessage,
  answerPrompt,
  answerForm,
  switchModel,
  stopRun,
  retryRun,
  recoverTask,
  undoAccept,
]);
// A person's own words. Rakazo takes 100,000 characters, which JSON can escape to six bytes each.
const worded = new Set([sendMessage, answerPrompt, answerForm]);
const paths = new Set([
  ...mustNameWorkspace,
  "/api/auth/sign-in/email",
  "/api/auth/sign-out",
  "/rpc/devWorkspace/capabilities",
  "/rpc/devWorkspace/projects/list",
  "/rpc/devWorkspace/tasks/list",
  "/rpc/devWorkspace/tasks/get",
  "/rpc/models/credentials",
  "/rpc/notifications/subscribe",
  "/rpc/spaces/list",
]);

/** One T3 model (`instanceId/slug`) and effort, or all three cleared to follow the bot again. */
function setsOnlyModel(input: Record<string, unknown>) {
  const { taskId, modelProvider, modelId, thinkingLevel } = input;
  if (Object.keys(input).length !== 4 || typeof taskId !== "string" || !taskId.trim()) return false;
  if (modelProvider === null) return modelId === null && thinkingLevel === null;
  return (
    modelProvider === "openai-compatible" &&
    typeof modelId === "string" &&
    modelId.length <= 160 &&
    /^[\w-]+\/\S+$/.test(modelId) &&
    (thinkingLevel === null ||
      (typeof thinkingLevel === "string" && /^(?:low|medium|high|xhigh|max)$/.test(thinkingLevel)))
  );
}

function isNamed(value: unknown) {
  return typeof value === "string" && value.trim().length > 0;
}

/** A message typed in T3, or Approve plan's continuation in its exact words under its own key. */
function saysOwnWords({ clientNonce, text }: Record<string, unknown>) {
  if (typeof clientNonce !== "string" || !isNamed(text)) return false;
  if (/^t3:[\da-f-]{36}$/.test(clientNonce)) return true;
  const plan = /^continue:approve:v([1-9]\d*):g[1-9]\d*:write(?::[1-9]\d*)?$/.exec(clientNonce);
  return (
    plan !== null &&
    text === `Plan v${plan[1]} is approved. Continue implementing the approved plan.`
  );
}

function answersForm({ action, values }: Record<string, unknown>) {
  if (action === "decline") return values === undefined;
  return (
    action === "accept" && typeof values === "object" && values !== null && !Array.isArray(values)
  );
}

/** Only one task's own chat, its run and its next model belong on these routes. */
function namesOneTask(path: string, body: string) {
  try {
    const sent = JSON.parse(body) as { json?: Record<string, unknown> };
    const input = sent?.json;
    if (!input || Object.keys(sent).length !== 1) return false;
    if (path === switchModel) return setsOnlyModel(input);
    // Without a `botId`, a `groupId` or anything else, Rakazo resolves the chat from the task alone.
    const holdsOnly = (...names: string[]) =>
      Object.keys(input).every((key) => names.includes(key));
    if (!isNamed(path === recoverTask || path === undoAccept ? input.taskId : input.devTaskId))
      return false;
    switch (path) {
      case taskChat:
        return holdsOnly("devTaskId");
      case stopRun:
        return (
          holdsOnly("devTaskId", "expectedRunId") &&
          (input.expectedRunId === undefined || isNamed(input.expectedRunId))
        );
      case recoverTask:
        return (
          holdsOnly("taskId", "action", "operationKey", "expectedVersion") &&
          (input.expectedVersion === undefined || Number.isSafeInteger(input.expectedVersion))
        );
      case undoAccept:
        return (
          holdsOnly("taskId", "candidateId", "operationKey", "expectedAcceptedAt") &&
          (input.expectedAcceptedAt == null || isNamed(input.expectedAcceptedAt))
        );
      case retryRun:
        return holdsOnly("devTaskId", "runId") && isNamed(input.runId);
      case olderMessages:
        return holdsOnly("devTaskId", "before") && Number.isSafeInteger(input.before);
      case sendMessage:
        return (
          holdsOnly("devTaskId", "expectedThreadId", "text", "clientNonce") &&
          isNamed(input.expectedThreadId) &&
          saysOwnWords(input)
        );
      case answerPrompt:
        return (
          holdsOnly("devTaskId", "expectedThreadId", "runId", "messageId", "answer") &&
          [input.expectedThreadId, input.runId, input.messageId, input.answer].every(isNamed)
        );
      case answerForm:
        return (
          holdsOnly("devTaskId", "messageId", "action", "values") &&
          isNamed(input.messageId) &&
          answersForm(input)
        );
      default:
        return false;
    }
  } catch {
    return false;
  }
}

// The desktop renderer has its own origin and no Rakazo browser cookies.
// Relay only explicit native requests. Neither direction forwards cookies.
export function rakazoDesktopPlugin(api: string): Plugin {
  const target = new URL(api);
  if (target.origin !== api || target.protocol !== "http:" || target.hostname !== "127.0.0.1") {
    throw new Error("The desktop Rakazo API must be on IPv4 loopback");
  }
  return {
    name: "rakazo-desktop",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__rakazo", (req, res) => {
        // Packaged T3 removes the desktop Origin on outbound main-frame requests.
        if (
          (req.headers.origin && req.headers.origin !== "t3code://app") ||
          !paths.has(req.url ?? "")
        ) {
          res.writeHead(403).end();
          return;
        }
        res.setHeader("Cache-Control", "no-store, no-transform");
        res.setHeader("Access-Control-Allow-Origin", "t3code://app");
        res.setHeader("Access-Control-Allow-Methods", "POST");
        res.setHeader(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type, Last-Event-ID, X-Rakazo-Space-Id",
        );
        if (req.method === "OPTIONS") {
          res.writeHead(204).end();
          return;
        }
        if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) {
          res.writeHead(400).end();
          return;
        }
        const workspaceId = req.headers["x-rakazo-space-id"];
        if (
          mustNameWorkspace.has(req.url ?? "") &&
          (typeof workspaceId !== "string" || !workspaceId.trim())
        ) {
          res.writeHead(403).end();
          return;
        }
        const forward = (send: (upstream: NodeHttp.ClientRequest) => void) => {
          const upstream = NodeHttp.request(
            target,
            {
              method: "POST",
              path: req.url,
              headers: {
                "content-type": "application/json",
                ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}),
                ...(typeof workspaceId === "string" ? { "x-rakazo-space-id": workspaceId } : {}),
              },
            },
            (reply) => {
              res.writeHead(reply.statusCode ?? 502, {
                "content-type": reply.headers["content-type"] ?? "application/json",
              });
              res.flushHeaders();
              reply.on("error", () => res.destroy());
              reply.pipe(res);
            },
          );
          upstream.on("error", () => {
            if (!res.headersSent) res.writeHead(502).end();
            else res.destroy();
          });
          res.on("close", () => upstream.destroy());
          send(upstream);
        };
        const path = req.url ?? "";
        if (!inspected.has(path)) {
          forward((upstream) => req.pipe(upstream));
          return;
        }
        // Nothing reaches Rakazo until the whole input names one task.
        const chunks: Buffer[] = [];
        let size = 0;
        const limit = worded.has(path) ? 640 * 1024 : 8192;
        req.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) {
            if (!res.writableEnded) res.writeHead(413).end();
            return;
          }
          chunks.push(chunk);
        });
        req.on("end", () => {
          if (res.writableEnded) return;
          const body = Buffer.concat(chunks);
          if (namesOneTask(path, body.toString("utf8"))) forward((upstream) => upstream.end(body));
          else res.writeHead(403).end();
        });
      });
    },
  };
}
