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
      const { email } = (await request.json()) as { email: string };
      return Response.json({ token: `${email.split("@")[0]}-session`, user: { email } });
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
  expect(authorizations.at(-1)).toBe("Bearer other-session");
  await expect(sessions.restore()).resolves.toMatchObject({
    ...scope,
    resumeId: expect.not.stringMatching("first-login"),
    token: "other-session",
    email: "other@example.com",
  });
  const unsaved = screen.getByText(/secure storage is unavailable/);
  expect(unsaved.query()).toBeNull();
  expect(JSON.parse(catalog)).toMatchObject({ pinnedEnvironmentIds });
  writable = false;
  await sessionButton.click();
  await expect.element(screen.getByLabelText("Email")).toBeVisible();

  await signIn("third@example.com");
  await expect.element(offline).toBeVisible();
  await expect.element(unsaved).toBeVisible();
  await sessionButton.click();
  await expect.element(screen.getByLabelText("Email")).toBeVisible();
  expect(catalog).toContain("other-session");
  const restarted: typeof import("../connection/rakazoSession") = await import(
    /* @vite-ignore */ new URL("../connection/rakazoSession.ts?restarted", import.meta.url).href
  );
  await expect(restarted.rakazoSessions(origin).restore()).resolves.toBeNull();

  // The window can regain focus as soon as the warning shows.
  const refocused = new MutationObserver(() => {
    if (!unsaved.query()) return;
    refocused.disconnect();
    writable = true;
    window.dispatchEvent(new Event("focus"));
  });
  refocused.observe(screen.container, { childList: true, subtree: true });
  await signIn("fourth@example.com");
  await vi.waitFor(() => expect(writable).toBe(true));
  await expect.element(unsaved).not.toBeInTheDocument();
  await expect(restarted.rakazoSessions(origin).restore()).resolves.toMatchObject({
    token: "fourth-session",
  });
});

it("never saves an older sign-in over another window's later sign-in or sign-out", async () => {
  let writable: boolean | Promise<boolean> = false;
  let writes = 0;
  let catalog = JSON.stringify(EMPTY_CONNECTION_CATALOG_DOCUMENT);
  const desktopBridge = {
    getClientPlatform: () => "linux",
    getSystemLocale: () => "en-US",
    getAppBranding: () => null,
    getRelayTelemetryEnabled: () => false,
    getLocalEnvironmentEnabled: () => false,
    getLocalEnvironmentBootstraps: () => [],
    getConnectionCatalog: async () => catalog,
    setConnectionCatalog: async (value: string) => {
      writes += 1;
      if (!(await writable)) return false;
      catalog = value;
      return true;
    },
  };
  vi.stubEnv("RAKAZO_DESKTOP_URL", "http://127.0.0.1:5174/__rakazo");
  using frames = new DisposableStack();
  // Like a window, a frame loads its own modules and shares browser storage and locks.
  const openWindow = async () => {
    const frame = frames.adopt(document.createElement("iframe"), (opened) => opened.remove());
    document.body.append(frame);
    const frameWindow = frame.contentWindow as Window & typeof globalThis;
    Object.assign(frameWindow, {
      desktopBridge,
      fetch: () => Promise.reject(new TypeError("Offline")),
      __vitest_browser_runner__: Reflect.get(window, "__vitest_browser_runner__"),
      __vitest_worker__: Reflect.get(window, "__vitest_worker__"),
    });
    const load = frameWindow.eval("(url) => import(url)") as (
      url: string,
    ) => Promise<typeof import("../connection/rakazoSession")>;
    const module = await load(new URL("../connection/rakazoSession.ts", import.meta.url).href);
    return module.rakazoSessions("http://127.0.0.1:5173");
  };
  const [oneWindow, otherWindow] = await Promise.all([openWindow(), openWindow()]);
  const login = (name: string) => ({ resumeId: name, token: `${name}-session`, email: name });
  const [older, newer, newest] = [login("older"), login("newer"), login("newest")];
  const saved = () => catalog.match(/\w+-session/)?.[0];
  await expect(oneWindow.save(older)).resolves.toBe(false);

  // The other window signs in between the first window's read and write.
  const { promise: held, resolve: release } = Promise.withResolvers<boolean>();
  writable = held;
  const before = writes;
  const savedAgain = oneWindow.saveAgain(older);
  await vi.waitFor(() => expect(writes).toBe(before + 1));
  writable = true;
  let settled = false;
  const signedIn = otherWindow.save(newer).finally(() => (settled = true));
  await vi.waitFor(async () => {
    const { pending = [] } = await navigator.locks.query();
    expect(settled || pending.some(({ name }) => name?.includes("rakazo"))).toBe(true);
  });
  release(true);
  await expect(savedAgain).resolves.toBe(true);
  await expect(signedIn).resolves.toBe(true);
  expect(saved()).toBe("newer-session");

  await expect(oneWindow.saveAgain(older)).resolves.toBe(false);
  expect(saved()).toBe("newer-session");
  await otherWindow.clear("newer");
  await expect(oneWindow.saveAgain(older)).resolves.toBe(false);
  expect(saved()).toBeUndefined();

  // A sign-in that storage refused is still the newest, until its own sign-out.
  writable = false;
  await expect(otherWindow.save(newest)).resolves.toBe(false);
  writable = true;
  await expect(oneWindow.saveAgain(older)).resolves.toBe(false);
  await expect(otherWindow.saveAgain(newest)).resolves.toBe(true);
  expect(saved()).toBe("newest-session");
  await otherWindow.clear("newest");
  await expect(otherWindow.saveAgain(newest)).resolves.toBe(false);
  expect(saved()).toBeUndefined();
});
