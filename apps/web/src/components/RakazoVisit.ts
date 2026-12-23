import type { AskRequest, rakazoClient, TaskModelPick } from "@t3tools/client-runtime/rakazo";
import type { FormDraft } from "@t3tools/client-runtime/rakazo-chat";

/** The unsent words for one project, with the bot they are for. */
export type SavedAsk = {
  text?: string;
  bot?: { id: string; name: string };
  models?: Readonly<Record<string, TaskModelPick>>;
  /** Asks no created task has settled. Each may have saved one, so the same ask replays its key. */
  unsettled?: ReadonlyArray<{ request: AskRequest; clientNonce: string; answered: boolean }>;
};

/** What is typed for one task and not yet in its chat. */
export type SavedReply = {
  text?: string;
  /** A message Rakazo has not confirmed. It may be saved, so the same words replay its key. */
  unsettled?: { text: string; clientNonce: string; answered: boolean } | undefined;
  /** By the message that asks. */
  answers?: Readonly<Record<string, FormDraft>>;
};

/** One account's use of one Rakazo, in memory only. Its client acts as that account or not at all. */
export type RakazoVisit = {
  readonly origin: string;
  /** The account Rakazo named, or one desktop sign-in. */
  readonly owner: string;
  readonly rakazo: NonNullable<ReturnType<typeof rakazoClient>>;
  readonly asks: Map<string, SavedAsk>;
  readonly replies: Map<string, SavedReply>;
  /** The project this account last had open, for when it comes back to the page. */
  project?: { spaceId: string; projectId: string };
};

let kept: RakazoVisit | null = null;

/** The visit this account is on or left. Another account's is dropped. */
export function openVisit(
  origin: string,
  owner: string,
  makeClient: () => RakazoVisit["rakazo"],
): RakazoVisit {
  if (kept?.owner !== owner || kept.origin !== origin)
    kept = { origin, owner, rakazo: makeClient(), asks: new Map(), replies: new Map() };
  return kept;
}

export function forgetVisit() {
  kept = null;
}
