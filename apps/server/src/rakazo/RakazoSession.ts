import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";

const SECRET = "rakazo-session";
const Session = Schema.Struct({ token: Schema.NonEmptyString, email: Schema.NonEmptyString });
type Session = typeof Session.Type;
const Saved = Schema.fromJsonString(
  Schema.Struct({ ...Session.fields, api: Schema.String, handleHash: Schema.String }),
);
const encodeSaved = Schema.encodeSync(Saved);
const decodeSaved = Schema.decodeOption(Saved);
const decodeSignIn = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      token: Schema.NonEmptyString,
      user: Schema.Struct({ email: Schema.NonEmptyString }),
    }),
  ),
);

/**
 * Holds the Rakazo tokens a desktop signed in with. The desktop only gets a random handle for each,
 * which works on this relay alone. The secret store keeps one session, for one Rakazo address.
 */
const make = Effect.fn("RakazoSession.make")(function* (api: string, secretsDir: string) {
  // Opened for each use, so a sign-in still works while the folder can't be, and is saved once it can.
  const store = ServerSecretStore.makeIn({ secretsDir });
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  // Every sign-in since this process started, or null once signed out, so another window keeps
  // the account it shows and a file that couldn't be removed doesn't bring a session back.
  const known = new Map<string, Session | null>();
  const oneAtATime = yield* Semaphore.make(1);

  const hash = (handle: string) =>
    digest.digestHex(Digest.sha256, new TextEncoder().encode(handle));
  const readSaved = store.pipe(
    Effect.flatMap((secrets) => secrets.get(SECRET)),
    Effect.map(Option.flatMap((bytes) => decodeSaved(new TextDecoder().decode(bytes)))),
    Effect.map(Option.filter((saved) => saved.api === api)),
  );
  const find = Effect.fnUntraced(function* (handle: string) {
    const handleHash = yield* hash(handle);
    const held = known.get(handleHash);
    if (held !== undefined) return held;
    const saved = Option.getOrNull(yield* readSaved);
    // It may have been signed out during the read.
    const heldSince = known.get(handleHash);
    if (heldSince !== undefined) return heldSince;
    if (saved?.handleHash !== handleHash) return null;
    const session = { token: saved.token, email: saved.email };
    known.set(handleHash, session);
    return session;
  });

  return {
    /** Takes Rakazo's sign-in reply and returns what the desktop may know of it. */
    signIn: Effect.fn("RakazoSession.signIn")(function* (reply: string) {
      const signedIn = Option.getOrNull(decodeSignIn(reply));
      if (!signedIn) return null;
      const handle = Base64Url.encode(yield* random.randomBytes(32));
      const { email } = signedIn.user;
      known.set(yield* hash(handle), { token: signedIn.token, email });
      return { handle, email };
    }),
    find,
    isSaved: Effect.fn("RakazoSession.isSaved")(function* (handle: string) {
      const saved = Option.getOrNull(yield* readSaved);
      return saved?.handleHash === (yield* hash(handle));
    }),
    /** Replaces whichever session was saved. The desktop decides which sign-in is the latest. */
    save: Effect.fn("RakazoSession.save")(function* (handle: string) {
      const session = yield* find(handle);
      if (!session) return false;
      const saved = encodeSaved({ ...session, api, handleHash: yield* hash(handle) });
      const secrets = yield* store;
      yield* secrets.set(SECRET, new TextEncoder().encode(saved));
      return true;
    }, oneAtATime.withPermits(1)),
    /** Ends a found session here. Returns false when its saved copy may remain. */
    forget: Effect.fn("RakazoSession.forget")(function* (handle: string) {
      const handleHash = yield* hash(handle);
      known.set(handleHash, null);
      return yield* readSaved.pipe(
        Effect.flatMap((saved) =>
          Option.getOrNull(saved)?.handleHash === handleHash
            ? Effect.flatMap(store, (secrets) => secrets.remove(SECRET))
            : Effect.void,
        ),
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
    }, oneAtATime.withPermits(1)),
  };
});

/**
 * Opens the sessions for a relay outside the server, in the secret store that a server started from
 * the same checkout uses. An implicit home, or T3's own, means its dev state: never the live install.
 */
export async function open(options: {
  api: string;
  userHome: string;
  t3Home?: string | undefined;
}) {
  const { runPromise } = ManagedRuntime.make(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer));
  const sessions = await runPromise(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const sharedHome = path.join(options.userHome, ".t3");
      const home = path.resolve(options.t3Home?.trim() || sharedHome);
      const { secretsDir } = yield* ServerConfig.deriveServerPaths(home, new URL(options.api), {
        baseDirIsExplicit: home !== sharedHome,
      });
      return yield* make(options.api, secretsDir);
    }),
  );
  return {
    signIn: (reply: string) => runPromise(sessions.signIn(reply)),
    find: (handle: string) => runPromise(sessions.find(handle)),
    isSaved: (handle: string) => runPromise(sessions.isSaved(handle)),
    save: (handle: string) => runPromise(sessions.save(handle)),
    forget: (handle: string) => runPromise(sessions.forget(handle)),
  };
}
