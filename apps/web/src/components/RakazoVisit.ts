import type { AskRequest, rakazoClient, TaskModelPick } from "@t3tools/client-runtime/rakazo";
import { noReply, type Reply } from "@t3tools/client-runtime/rakazo-reply";
import { createStore, type StoreApi } from "zustand";

/** The unsent words for one project, with the bot they are for. */
export type SavedAsk = {
  text?: string;
  bot?: { id: string; name: string };
  /** By bot. Null goes back to what Rakazo runs by default. */
  models?: Readonly<Record<string, TaskModelPick | null>>;
  /** Asks no created task has settled. Each may have saved one, so the same ask replays its key. */
  unsettled?: ReadonlyArray<{ request: AskRequest; clientNonce: string; answered: boolean }>;
};

/** One account's use of one Rakazo, in memory only. Its client acts as that account or not at all. */
export type RakazoVisit = {
  readonly origin: string;
  /** The account Rakazo named, or one desktop sign-in. */
  readonly owner: string;
  readonly rakazo: NonNullable<ReturnType<typeof rakazoClient>>;
  readonly asks: Map<string, SavedAsk>;
  /** By workspace and task. A result lands here even when its task is no longer on screen. */
  readonly replies: StoreApi<Readonly<Record<string, Reply>>>;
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
    kept = {
      origin,
      owner,
      rakazo: makeClient(),
      asks: new Map(),
      replies: createStore(() => ({})),
    };
  return kept;
}

export function replyKeyOf(workspaceId: string, taskId: string) {
  return workspaceId + "\n" + taskId;
}

export function changeReply(
  { replies }: RakazoVisit,
  replyKey: string,
  step: (reply: Reply) => Reply,
) {
  const before = replies.getState()[replyKey] ?? noReply;
  const after = step(before);
  if (after !== before) replies.setState({ [replyKey]: after });
  return { before, after };
}

export function forgetVisit() {
  kept = null;
}
