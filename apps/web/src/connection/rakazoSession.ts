import { desktopSession } from "@t3tools/client-runtime/rakazo";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AtomRegistry } from "effect/reactivity";

import { rakazoDesktopUrl } from "../env";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { connectionAtomRuntime } from "./runtime";
import { RakazoSessionStore } from "./storage";

/** The handle only works on the relay, which holds Rakazo's token and keeps it in T3's secret store. */
export type DesktopSession = NonNullable<ReturnType<typeof desktopSession>>;
/** Unsaved, a session may not outlast a restart. */
export type HeldSession = DesktopSession & { saved: boolean };
// The last sign-in from any window, removed by its sign-out so that no older one is saved again.
const latestKey = "t3code:rakazo:handle";
// Its handle goes to no other relay, and names no session for another Rakazo.
const Latest = Schema.NullOr(
  Schema.Struct({
    origin: Schema.String,
    apiOrigin: Schema.String,
    relayUrl: Schema.String,
    handle: Schema.NonEmptyString,
  }),
);
const relayTimeoutMs = 15_000;

export function callRelay(path: string, body: unknown, handle?: string, signal?: AbortSignal) {
  return fetch(rakazoDesktopUrl + path, {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(handle === undefined ? {} : { Authorization: `Bearer ${handle}` }),
    },
    body: JSON.stringify(body),
    signal: signal ?? null,
  });
}

async function askRelay(path: string, handle: string): Promise<unknown> {
  // Another window's save waits for this one.
  const response = await callRelay(path, {}, handle, AbortSignal.timeout(relayTimeoutMs));
  return response.ok ? response.json() : null;
}

const isSaved = Schema.is(Schema.Struct({ saved: Schema.Literal(true) }));

/** A handle that browser storage refused can't be found again after a reload. */
function isRemembered(handle: string) {
  try {
    return window.localStorage.getItem(latestKey)?.includes(handle) ?? false;
  } catch {
    return false;
  }
}

/** Before the relay kept them, sign-ins were saved in the connection catalog. None is used again. */
async function dropCatalogSession() {
  const context = await Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime),
  );
  await Effect.runPromise(Context.get(context, RakazoSessionStore).drop);
}

async function saveOnRelay({ handle }: DesktopSession) {
  const reply = await askRelay("/session/save", handle).catch(() => null);
  return isSaved(reply) && isRemembered(handle);
}

/** Every change to the latest handle and the relay's saved copy, one window at a time. */
function change<T>(run: () => Promise<T>) {
  return navigator.locks.request(latestKey, run);
}

export function rakazoSessions(origin: string) {
  const apiOrigin = import.meta.env.VITE_RAKAZO_API_ORIGIN?.trim() || origin;
  const relayUrl = rakazoDesktopUrl ?? "";

  function readLatest() {
    const latest = readLocalStorageValue(latestKey, null, Latest);
    return latest?.origin === origin &&
      latest.apiOrigin === apiOrigin &&
      latest.relayUrl === relayUrl
      ? latest.handle
      : null;
  }

  return {
    async restore(): Promise<HeldSession | null> {
      void dropCatalogSession().catch(() => undefined);
      const handle = readLatest();
      if (!handle) return null;
      const reply = await askRelay("/session/resume", handle).catch(() => null);
      const session = desktopSession(reply);
      return session && { ...session, saved: isSaved(reply) && isRemembered(handle) };
    },
    /** Saves a new sign-in. Resolves false when it may not outlast a restart. */
    save(session: DesktopSession) {
      return change(async () => {
        const latest = { origin, apiOrigin, relayUrl, handle: session.handle };
        writeLocalStorageValue(latestKey, latest, null, Latest, { keepRejected: true });
        return saveOnRelay(session);
      });
    },
    /** Saves an unsaved sign-in, unless it has ended or any window has signed in since. */
    saveAgain(session: DesktopSession) {
      return change(async () => readLatest() === session.handle && saveOnRelay(session));
    },
    /** Forgets the handle here. `signOut` ends the session it stands for. */
    forget({ handle }: DesktopSession) {
      return change(async () => {
        if (readLatest() === handle) writeLocalStorageValue(latestKey, null, null, Latest);
      });
    },
    /** Drops the relay's copy and ends the session in Rakazo. Resolves false when either may remain. */
    signOut({ handle }: DesktopSession) {
      return callRelay("/api/auth/sign-out", {}, handle).then(
        (response) => response.ok,
        () => false,
      );
    },
  };
}
