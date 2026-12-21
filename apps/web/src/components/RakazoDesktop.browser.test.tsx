import { EMPTY_CONNECTION_CATALOG_DOCUMENT } from "@t3tools/client-runtime/platform";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";

import { render, stubGlobal } from "../../test/render";

it("restores the desktop session offline, forgets it on sign-out and saves a new login", async () => {
  const origin = "http://127.0.0.1:5173";
  const scope = {
    origin,
    apiOrigin: import.meta.env.VITE_RAKAZO_API_ORIGIN?.trim() || origin,
    relayUrl: "http://127.0.0.1:5174/__rakazo",
  };
  const otherConnections = { ...EMPTY_CONNECTION_CATALOG_DOCUMENT, pinnedEnvironmentIds: ["work"] };
  const resumeKey = "t3code:rakazo:resume";
  localStorage.setItem(resumeKey, JSON.stringify("first-login"));
  let writable = true;
  let catalog = JSON.stringify({
    ...otherConnections,
    rakazoSession: {
      ...scope,
      resumeId: "first-login",
      token: "saved-session",
      email: "person@example.com",
    },
  });
  using _bridge = stubGlobal("desktopBridge", {
    getClientPlatform: () => "linux",
    getSystemLocale: () => "en-US",
    getAppBranding: () => null,
    getRelayTelemetryEnabled: () => false,
    getLocalEnvironmentEnabled: () => false,
    getLocalEnvironmentBootstraps: () => [],
    getConnectionCatalog: async () => catalog,
    setConnectionCatalog: async (value: string) => {
      if (!writable) return false;
      catalog = value;
      return true;
    },
  });
  const authorizations: Array<string | null> = [];
  using _fetch = stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url === scope.relayUrl + "/api/auth/sign-in/email") {
      return Response.json({ token: "new-session", user: { email: "other@example.com" } });
    }
    if (request.url === scope.relayUrl + "/rpc/spaces/list") {
      authorizations.push(request.headers.get("Authorization"));
    }
    throw new TypeError("Offline");
  });
  vi.stubEnv("RAKAZO_DESKTOP_URL", scope.relayUrl);
  const { RakazoHome } = await import("./RakazoHome");
  const { liveT3Models } = await import("./RakazoAsk.logic");
  const models = liveT3Models([], DEFAULT_UNIFIED_SETTINGS, null);
  await using screen = await render(<RakazoHome origin={origin} t3Models={models} />);
  const sessionButton = screen.getByRole("button", { name: /Sign .* Rakazo/ });
  await expect.element(sessionButton).toBeVisible();
  expect(sessionButton.element().textContent).toBe("Sign out of Rakazo");
  const offline = screen.getByText(/Rakazo disconnected/);
  await expect.element(offline).toBeVisible();
  expect(authorizations).toEqual(["Bearer saved-session"]);

  await screen.getByRole("button", { name: "Sign out of Rakazo" }).click();
  await expect.element(screen.getByLabelText("Email")).toBeVisible();
  expect(JSON.parse(catalog)).toEqual(otherConnections);

  await screen.getByLabelText("Email").fill("other@example.com");
  await screen.getByLabelText("Password").fill("test-password");
  await screen.getByRole("button", { name: "Sign in to Rakazo" }).click();
  await expect.element(offline).toBeVisible();
  expect(authorizations.at(-1)).toBe("Bearer new-session");
  const resumeId = JSON.parse(localStorage.getItem(resumeKey) ?? "null");
  expect(resumeId).toBeTypeOf("string");
  expect(resumeId).not.toBe("first-login");
  expect(JSON.parse(catalog)).toEqual({
    ...otherConnections,
    rakazoSession: { ...scope, resumeId, token: "new-session", email: "other@example.com" },
  });
  writable = false;
  await sessionButton.click();
  await expect.element(screen.getByLabelText("Email")).toBeVisible();
  expect(localStorage.getItem(resumeKey)).toBeNull();
  await screen.unmount();
  await using reopened = await render(<RakazoHome origin={origin} t3Models={models} />);
  await expect.element(reopened.getByLabelText("Email")).toBeVisible();
});
