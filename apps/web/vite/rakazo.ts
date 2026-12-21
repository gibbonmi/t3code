// oxlint-disable effecttsgo/node-builtin-import -- Vite's Connect middleware streams the HTTP response, including server-sent events.
import * as NodeHttp from "node:http";
import type { Plugin } from "vite-plus";

// Each write must name its workspace instead of acting in the session's default.
const writes = new Set([
  "/rpc/devWorkspace/projects/create",
  "/rpc/devWorkspace/tasks/create",
  "/rpc/devWorkspace/plans/approve",
  "/rpc/devWorkspace/candidates/accept",
  "/rpc/threads/send",
]);
const paths = new Set([
  ...writes,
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
        if (writes.has(req.url ?? "") && (typeof workspaceId !== "string" || !workspaceId.trim())) {
          res.writeHead(403).end();
          return;
        }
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
        req.pipe(upstream);
      });
    },
  };
}
