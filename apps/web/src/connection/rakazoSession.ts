import type { desktopSession } from "@t3tools/client-runtime/rakazo";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AtomRegistry } from "effect/reactivity";

import { rakazoDesktopUrl } from "../env";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { connectionAtomRuntime } from "./runtime";
import { RakazoSessionStore } from "./storage";

export type DesktopSession = NonNullable<ReturnType<typeof desktopSession>>;
const isSavedSession = Schema.is(
  Schema.Struct({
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
          Effect.map(matches),
        ),
      ).catch(() => null);
    },
    save(session: DesktopSession) {
      return update(session, () => ({
        origin,
        apiOrigin,
        relayUrl,
        token: session.token,
        email: session.email,
      }));
    },
    async clear(token: string) {
      if (memoryOnly?.origin === origin && memoryOnly.session?.token !== token) return;
      await update(null, (previous) => (matches(previous)?.token === token ? undefined : previous));
    },
  };
}
