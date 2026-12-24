import { EMPTY_CONNECTION_CATALOG_DOCUMENT } from "@t3tools/client-runtime/platform";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";

import { render, stubGlobal } from "../../test/render";

const origin = "http://127.0.0.1:5173";
const relayUrl = "http://127.0.0.1:5174/__rakazo";
const sessionOf = (name: string) => ({ handle: `${name}-handle`, email: `${name}@example.com` });

/** The relay's own contract is tested in rakazoRelay.test.ts. */
function serveRelay() {
  const relay = {
    canSave: true as boolean | Promise<boolean>,
    refusal: null as 401 | 403 | null,
    saved: null as string | null,
    calls: [] as string[],
    callsTo: (path: string) => relay.calls.filter((call) => call.startsWith(`${path} `)),
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const url = input instanceof Request ? input.url : String(input);
      const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
      const handle = headers.get("Authorization")?.replace("Bearer ", "") ?? "";
      const path = url.replace(relayUrl, "");
      relay.calls.push(`${path} ${handle}`);
      switch (path) {
        case "/api/auth/sign-in/email": {
          const { email } = JSON.parse(String(init?.body)) as { email: string };
          return Response.json(sessionOf(email.split("@")[0]!));
        }
        case "/session/resume":
          return relay.saved === handle
            ? Response.json({ ...sessionOf(handle.replace("-handle", "")), saved: true })
            : Response.json({}, { status: 401 });
        case "/session/save":
          if (!(await relay.canSave)) return Response.json({ saved: false });
          relay.saved = handle;
          return Response.json({ saved: true });
        case "/api/auth/sign-out":
          if (relay.saved === handle) relay.saved = null;
          return Response.json({});
        case "/rpc/spaces/list":
          if (relay.refusal) {
            const code = relay.refusal === 403 ? "FORBIDDEN" : "UNAUTHORIZED";
            const json = { defined: false, code, status: relay.refusal, message: "Access denied" };
            return Response.json({ json }, { status: relay.refusal });
          }
      }
      throw new TypeError("Offline");
    },
  };
  return relay;
}

const desktopBridge = {
  getClientPlatform: () => "linux",
  getSystemLocale: () => "en-US",
  getAppBranding: () => null,
  getRelayTelemetryEnabled: () => false,
  getLocalEnvironmentEnabled: () => false,
  getLocalEnvironmentBootstraps: () => [],
};

it("keeps the desktop session until Rakazo rejects it or the person signs out", async () => {
  const relay = serveRelay();
  const pinnedEnvironmentIds = ["work"];
  let catalog = JSON.stringify({
    ...EMPTY_CONNECTION_CATALOG_DOCUMENT,
    pinnedEnvironmentIds,
    credentials: [
      {
        connectionId: "rakazo:session",
        credential: { _tag: "BearerConnectionCredential", token: '{"token":"rakazo-token"}' },
      },
    ],
  });
  using _bridge = stubGlobal("desktopBridge", {
    ...desktopBridge,
    getConnectionCatalog: async () => catalog,
    setConnectionCatalog: async (value: string) => {
      catalog = value;
      return true;
    },
  });
  using _fetch = stubGlobal("fetch", relay.fetch);
  vi.stubEnv("RAKAZO_DESKTOP_URL", relayUrl);
  const { rakazoSessions } = await import("../connection/rakazoSession");
  const sessions = rakazoSessions(origin);
  await sessions.save(sessionOf("saved"));
  relay.refusal = 403;
  const { RakazoHome } = await import("./RakazoHome");
  const { liveT3Models } = await import("./RakazoAsk.logic");
  const models = liveT3Models([], DEFAULT_UNIFIED_SETTINGS, null);
  await using screen = await render(<RakazoHome origin={origin} t3Models={models} />);
  const sessionButton = screen.getByRole("button", { name: /Sign .* Rakazo/ });
  await expect.element(sessionButton).toHaveTextContent("Sign out of Rakazo");
  const offline = screen.getByText(/Rakazo disconnected/);
  await expect.element(offline).toBeVisible();
  expect(relay.callsTo("/rpc/spaces/list")).toEqual(["/rpc/spaces/list saved-handle"]);
  expect(relay.saved).toBe("saved-handle");
  // The token that an earlier version kept in the catalog is dropped, and nothing else.
  await vi.waitFor(() =>
    expect(JSON.parse(catalog)).toEqual({
      ...EMPTY_CONNECTION_CATALOG_DOCUMENT,
      pinnedEnvironmentIds,
    }),
  );

  relay.refusal = 401;
  window.dispatchEvent(new Event("focus"));
  await expect.element(screen.getByLabelText("Email")).toBeVisible();
  expect(relay.saved).toBeNull();
  await expect(sessions.restore()).resolves.toBeNull();

  relay.refusal = null;
  async function signIn(email: string) {
    await screen.getByLabelText("Email").fill(email);
    await screen.getByLabelText("Password").fill("test-password");
    await screen.getByRole("button", { name: "Sign in to Rakazo" }).click();
  }
  await signIn("other@example.com");
  await expect.element(offline).toBeVisible();
  expect(relay.callsTo("/rpc/spaces/list").at(-1)).toBe("/rpc/spaces/list other-handle");
  await expect(sessions.restore()).resolves.toEqual({ ...sessionOf("other"), saved: true });
  const unsaved = screen.getByText(/couldn't save your Rakazo sign-in/);
  expect(unsaved.query()).toBeNull();
  await sessionButton.click();
  await expect.element(screen.getByLabelText("Email")).toBeVisible();
  expect(relay.saved).toBeNull();

  // The window can regain focus as soon as the warning shows.
  relay.canSave = false;
  const refocused = new MutationObserver(() => {
    if (!unsaved.query()) return;
    refocused.disconnect();
    relay.canSave = true;
    window.dispatchEvent(new Event("focus"));
  });
  refocused.observe(screen.container, { childList: true, subtree: true });
  await signIn("later@example.com");
  await vi.waitFor(() => expect(relay.canSave).toBe(true));
  await expect.element(unsaved).not.toBeInTheDocument();
  await expect(sessions.restore()).resolves.toEqual({ ...sessionOf("later"), saved: true });
});

it("never saves an older sign-in over another window's later one, or sends it to another relay", async () => {
  const relay = serveRelay();
  using frames = new DisposableStack();
  // Like a window, a frame loads its own modules and shares browser storage and locks.
  const openWindow = async (url = relayUrl, fetch = relay.fetch) => {
    vi.stubEnv("RAKAZO_DESKTOP_URL", url);
    const frame = frames.adopt(document.createElement("iframe"), (opened) => opened.remove());
    document.body.append(frame);
    const frameWindow = frame.contentWindow as Window & typeof globalThis;
    Object.assign(frameWindow, {
      desktopBridge: {
        ...desktopBridge,
        getConnectionCatalog: async () => null,
        setConnectionCatalog: async () => false,
      },
      fetch,
      __vitest_browser_runner__: Reflect.get(window, "__vitest_browser_runner__"),
      __vitest_worker__: Reflect.get(window, "__vitest_worker__"),
    });
    const load = frameWindow.eval("(url) => import(url)") as (
      url: string,
    ) => Promise<typeof import("../connection/rakazoSession")>;
    return load(new URL("../connection/rakazoSession.ts", import.meta.url).href);
  };
  const oneWindow = (await openWindow()).rakazoSessions(origin);
  const otherWindow = (await openWindow()).rakazoSessions(origin);
  const [older, newer, newest] = [sessionOf("older"), sessionOf("newer"), sessionOf("newest")];
  relay.canSave = false;
  await expect(oneWindow.save(older)).resolves.toBe(false);

  // The other window signs in while the relay still saves the first one's.
  const { promise: held, resolve: release } = Promise.withResolvers<boolean>();
  relay.canSave = held;
  const savedAgain = oneWindow.saveAgain(older);
  await vi.waitFor(() => expect(relay.callsTo("/session/save")).toHaveLength(2));
  relay.canSave = true;
  let settled = false;
  const signedIn = otherWindow.save(newer).finally(() => (settled = true));
  await vi.waitFor(async () => {
    const { pending = [] } = await navigator.locks.query();
    expect(settled || pending.some(({ name }) => name?.includes("rakazo"))).toBe(true);
  });
  release(true);
  await expect(savedAgain).resolves.toBe(true);
  await expect(signedIn).resolves.toBe(true);
  expect(relay.saved).toBe(newer.handle);

  await expect(oneWindow.saveAgain(older)).resolves.toBe(false);
  expect(relay.saved).toBe(newer.handle);
  await otherWindow.forget(newer);
  await otherWindow.signOut(newer);
  await expect(oneWindow.saveAgain(older)).resolves.toBe(false);
  expect(relay.saved).toBeNull();

  // A sign-in that the relay couldn't save is still the newest, until its own sign-out.
  relay.canSave = false;
  await expect(otherWindow.save(newest)).resolves.toBe(false);
  relay.canSave = true;
  await expect(oneWindow.saveAgain(older)).resolves.toBe(false);
  await oneWindow.forget(older);
  await expect(otherWindow.saveAgain(newest)).resolves.toBe(true);
  expect(relay.saved).toBe(newest.handle);

  // T3 now starts with another relay, Rakazo web app or Rakazo API.
  const elsewhere = vi.fn<typeof fetch>(async () => Response.json({ ...newest, saved: true }));
  const otherRelay = await openWindow("http://127.0.0.1:5184/__rakazo", elsewhere);
  await expect(otherRelay.rakazoSessions(origin).restore()).resolves.toBeNull();
  const moved = await openWindow(relayUrl, elsewhere);
  await expect(moved.rakazoSessions("http://127.0.0.1:5183").restore()).resolves.toBeNull();
  vi.stubEnv("VITE_RAKAZO_API_ORIGIN", "http://127.0.0.1:3110");
  await expect(moved.rakazoSessions(origin).restore()).resolves.toBeNull();
  vi.stubEnv("VITE_RAKAZO_API_ORIGIN", undefined);
  expect(elsewhere).not.toHaveBeenCalled();
  await expect(oneWindow.restore()).resolves.toEqual({ ...newest, saved: true });

  await otherWindow.forget(newest);
  await expect(otherWindow.saveAgain(newest)).resolves.toBe(false);
  await expect(oneWindow.restore()).resolves.toBeNull();
});
