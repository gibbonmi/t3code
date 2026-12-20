import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import RakazoHome from "./RakazoHome";

const origin = "http://127.0.0.1:5173";

/** Rakazo's API for two workspaces both named Personal, each with an idle Chief. */
function serveRakazo() {
  const projects: Array<{ id: string; spaceId: string; repositoryKey: string }> = [];
  const creates: Array<string | null> = [];
  const createReply = Promise.withResolvers<void>();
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
    switch (new URL(request.url).pathname) {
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
      case "/rpc/devWorkspace/tasks/list":
        return Response.json({ json: [] });
      case "/rpc/notifications/subscribe":
        return new Promise<Response>((_, reject) => {
          request.signal.addEventListener("abort", () => reject(request.signal.reason));
        });
      default:
        throw new Error("Unexpected request " + request.url);
    }
  });
  return { creates, releaseCreate: () => createReply.resolve() };
}

it("imports a repository only after one confirmation and keeps the other on offer", async () => {
  const rakazo = serveRakazo();
  await using screen = await render(<RakazoHome origin={origin} />);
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
  await using screen = await render(<RakazoHome origin={origin} />);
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
