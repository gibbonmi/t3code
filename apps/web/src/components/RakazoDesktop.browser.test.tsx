import {
  ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
} from "@t3tools/client-runtime/platform";
import { EnvironmentId } from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { expect, it, vi } from "vite-plus/test";

import { render, stubGlobal } from "../../test/render";

// The released app writes the same catalog, and drops every field it doesn't know.
const ReleasedCatalog = Schema.fromJsonString(
  Schema.Struct(
    Struct.pick(ConnectionCatalogDocument.fields, Struct.keys(EMPTY_CONNECTION_CATALOG_DOCUMENT)),
  ),
);
const decodeReleased = Schema.decodeSync(ReleasedCatalog);
const encodeReleased = Schema.encodeSync(ReleasedCatalog);

it("keeps the desktop session until Rakazo rejects it or the person signs out", async () => {
  const origin = "http://127.0.0.1:5173";
  const scope = {
    origin,
    apiOrigin: import.meta.env.VITE_RAKAZO_API_ORIGIN?.trim() || origin,
    relayUrl: "http://127.0.0.1:5174/__rakazo",
  };
  const pinnedEnvironmentIds = [EnvironmentId.make("work")];
  let writable = true;
  let catalog = JSON.stringify(EMPTY_CONNECTION_CATALOG_DOCUMENT);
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
  let refusal: 401 | 403 | null = 403;
  using _fetch = stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url === scope.relayUrl + "/api/auth/sign-in/email") {
      return Response.json({ token: "new-session", user: { email: "other@example.com" } });
    }
    if (request.url === scope.relayUrl + "/rpc/spaces/list") {
      authorizations.push(request.headers.get("Authorization"));
      if (refusal) {
        const code = refusal === 403 ? "FORBIDDEN" : "UNAUTHORIZED";
        const json = { defined: false, code, status: refusal, message: "Access denied" };
        return Response.json({ json }, { status: refusal });
      }
    }
    throw new TypeError("Offline");
  });
  vi.stubEnv("RAKAZO_DESKTOP_URL", scope.relayUrl);
  const { rakazoSessions } = await import("../connection/rakazoSession");
  const sessions = rakazoSessions(origin);
  await sessions.save({
    resumeId: "first-login",
    token: "saved-session",
    email: "person@example.com",
  });
  // A crash loses what browser storage hadn't written yet.
  localStorage.clear();
  catalog = encodeReleased({ ...decodeReleased(catalog), pinnedEnvironmentIds });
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
  expect(catalog).toContain("saved-session");

  refusal = 401;
  window.dispatchEvent(new Event("focus"));
  await expect.element(screen.getByLabelText("Email")).toBeVisible();
  expect(authorizations).toEqual(["Bearer saved-session", "Bearer saved-session"]);
  expect(JSON.parse(catalog)).toEqual({
    ...EMPTY_CONNECTION_CATALOG_DOCUMENT,
    pinnedEnvironmentIds,
  });

  refusal = null;
  async function signIn(email: string) {
    await screen.getByLabelText("Email").fill(email);
    await screen.getByLabelText("Password").fill("test-password");
    await screen.getByRole("button", { name: "Sign in to Rakazo" }).click();
  }
  await signIn("other@example.com");
  await expect.element(offline).toBeVisible();
  expect(authorizations.at(-1)).toBe("Bearer new-session");
  await expect(sessions.restore()).resolves.toEqual({
    ...scope,
    resumeId: expect.not.stringMatching("first-login"),
    token: "new-session",
    email: "other@example.com",
  });
  expect(JSON.parse(catalog)).toMatchObject({ pinnedEnvironmentIds });
  writable = false;
  await sessionButton.click();
  await expect.element(screen.getByLabelText("Email")).toBeVisible();

  // This login never reaches the catalog, which still holds the one ended before it.
  await signIn("third@example.com");
  await expect.element(offline).toBeVisible();
  await sessionButton.click();
  await expect.element(screen.getByLabelText("Email")).toBeVisible();
  expect(catalog).toContain("new-session");
  const restarted: typeof import("../connection/rakazoSession") = await import(
    // A second copy of the module starts without the first one's memory, as a restart does.
    /* @vite-ignore */ new URL("../connection/rakazoSession.ts?restarted", import.meta.url).href
  );
  await expect(restarted.rakazoSessions(origin).restore()).resolves.toBeNull();
});
