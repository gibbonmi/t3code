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
const resumeKey = "t3code:rakazo:resume";
const ResumeId = Schema.NullOr(Schema.NonEmptyString);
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

  async function update(session: DesktopSession | null, change: (previous: unknown) => unknown) {
    try {
      await Effect.runPromise(store.pipe(Effect.flatMap((storage) => storage.update(change))));
      memoryOnly = undefined;
    } catch {
      memoryOnly = { origin, session };
    }
  }

  return {
    async restore() {
      if (memoryOnly?.origin === origin) return memoryOnly.session;
      return Effect.runPromise(
        store.pipe(
          Effect.flatMap((storage) => storage.read),
          Effect.map((previous) => {
            const saved = matches(previous);
            return saved && saved.resumeId === readLocalStorageValue(resumeKey, null, ResumeId)
              ? saved
              : null;
          }),
        ),
      ).catch(() => null);
    },
    save(session: DesktopSession) {
      writeLocalStorageValue(resumeKey, session.resumeId, null, ResumeId);
      return update(session, () => ({
        resumeId: session.resumeId,
        origin,
        apiOrigin,
        relayUrl,
        token: session.token,
        email: session.email,
      }));
    },
    async clear(resumeId: string) {
      if (memoryOnly?.origin === origin && memoryOnly.session?.resumeId !== resumeId) return;
      if (readLocalStorageValue(resumeKey, null, ResumeId) === resumeId) {
        writeLocalStorageValue(resumeKey, null, null, ResumeId);
      }
      await update(null, (previous) =>
        matches(previous)?.resumeId === resumeId ? undefined : previous,
      );
    },
  };
}
