import type { desktopSession } from "@t3tools/client-runtime/rakazo";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AtomRegistry } from "effect/reactivity";

import { rakazoDesktopUrl } from "../env";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { connectionAtomRuntime } from "./runtime";
import { RakazoSessionStore } from "./storage";

export type DesktopSession = NonNullable<ReturnType<typeof desktopSession>> & { resumeId: string };
/** Unsaved, a session lasts until T3 reloads or quits. */
export type HeldSession = DesktopSession & { saved: boolean };
const endedKey = "t3code:rakazo:ended";
// The last sign-in from any window, kept past its sign-out so that no older one is saved again.
const latestKey = "t3code:rakazo:latest";
const catalogLock = "t3code:rakazo:catalog";
const EndedIds = Schema.Array(Schema.String);
const isSavedSession = Schema.is(
  Schema.Struct({
    resumeId: Schema.NonEmptyString,
    origin: Schema.String,
    apiOrigin: Schema.String,
    relayUrl: Schema.String,
    token: Schema.NonEmptyString,
    email: Schema.NonEmptyString,
  }),
);

const store = AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
  Effect.map((context) => Context.get(context, RakazoSessionStore)),
);

let memoryOnly: { origin: string; session: DesktopSession | null } | undefined;

export function rakazoSessions(origin: string) {
  const apiOrigin = import.meta.env.VITE_RAKAZO_API_ORIGIN?.trim() || origin;
  const relayUrl = rakazoDesktopUrl;
  function matches(previous: unknown) {
    return isSavedSession(previous) &&
      previous.origin === origin &&
      previous.apiOrigin === apiOrigin &&
      previous.relayUrl === relayUrl
      ? previous
      : null;
  }

  function hasEnded(resumeId: string) {
    return readLocalStorageValue(endedKey, [], EndedIds).includes(resumeId);
  }

  /** Resolves false when storage refuses the change, or when `begin` does. */
  async function update(
    session: DesktopSession | null,
    change: (previous: unknown) => unknown,
    begin = () => true,
  ) {
    try {
      const storage = await Effect.runPromise(store);
      // Another T3 window can read and write the same catalog.
      return await navigator.locks.request(catalogLock, async () => {
        if (!begin()) return false;
        await Effect.runPromise(storage.update(change));
        memoryOnly = undefined;
        return true;
      });
    } catch {
      memoryOnly = { origin, session };
      return false;
    }
  }

  function write(session: DesktopSession, begin: () => boolean) {
    const { resumeId, token, email } = session;
    return update(session, () => ({ resumeId, origin, apiOrigin, relayUrl, token, email }), begin);
  }

  return {
    async restore(): Promise<HeldSession | null> {
      if (memoryOnly?.origin === origin)
        return memoryOnly.session && { ...memoryOnly.session, saved: false };
      return Effect.runPromise(
        store.pipe(
          Effect.flatMap((storage) => storage.read),
          Effect.map((previous) => {
            const saved = matches(previous);
            return saved && !hasEnded(saved.resumeId) ? { ...saved, saved: true } : null;
          }),
        ),
      ).catch(() => null);
    },
    /** Saves a new sign-in. Resolves false when storage refused it. */
    save(session: DesktopSession) {
      return write(session, () => {
        writeLocalStorageValue(latestKey, session.resumeId, "", Schema.String);
        return true;
      });
    },
    /** Saves a refused sign-in, unless it has ended or any window has signed in since. */
    saveAgain(session: DesktopSession) {
      return write(
        session,
        () =>
          readLocalStorageValue(latestKey, "", Schema.String) === session.resumeId &&
          !hasEnded(session.resumeId),
      );
    },
    async clear(resumeId: string) {
      writeLocalStorageValue(endedKey, (ended) => [...ended, resumeId], [], EndedIds);
      if (memoryOnly?.origin === origin && memoryOnly.session?.resumeId !== resumeId) return;
      await update(null, (previous) =>
        matches(previous)?.resumeId === resumeId ? undefined : previous,
      );
    },
  };
}
