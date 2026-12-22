import type { AskRequest, rakazoClient, TaskModel } from "@t3tools/client-runtime/rakazo";

/** The unsent words for one project, with the bot they are for. */
export type SavedAsk = {
  text?: string;
  bot?: { id: string; name: string };
  models?: Readonly<Record<string, TaskModel>>;
  unanswered?: { request: AskRequest; clientNonce: string } | undefined;
};

/** One account's use of one Rakazo, in memory only. Its client acts as that account or not at all. */
export type RakazoVisit = {
  readonly origin: string;
  /** Null for an account Rakazo didn't name, which is never recognized again. */
  readonly owner: string | null;
  readonly rakazo: NonNullable<ReturnType<typeof rakazoClient>>;
  readonly asks: Map<string, SavedAsk>;
};

let kept: RakazoVisit | null = null;

/** The visit this account is on or left. Another account's is dropped. */
export function openVisit(
  origin: string,
  owner: string | null,
  current: RakazoVisit | null,
  makeClient: () => RakazoVisit["rakazo"],
) {
  if (current?.owner === owner) return current;
  if (owner !== null && kept?.owner === owner && kept.origin === origin) return kept;
  const visit: RakazoVisit = { origin, owner, rakazo: makeClient(), asks: new Map() };
  if (owner !== null) kept = visit;
  return visit;
}

export function forgetVisit() {
  kept = null;
}
