import type { AskRequest, rakazoClient, TaskModelPick } from "@t3tools/client-runtime/rakazo";
import type { TaskChat } from "@t3tools/client-runtime/rakazo-chat";
import {
  everyOpenQuestionAnswered,
  mustWaitFor,
  noReply,
  type Reply,
} from "@t3tools/client-runtime/rakazo-reply";
import { createStore, type StoreApi, useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";

/** The unsent words for one project, with the bot they are for. */
export type SavedAsk = {
  text?: string;
  bot?: { id: string; name: string };
  models?: Readonly<Record<string, TaskModelPick | "default">>;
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

/** Kept with the visit, since a person can leave the page and come back to answer meanwhile. */
export function setApprovalInFlight(
  visit: RakazoVisit,
  spaceId: string,
  taskId: string,
  inFlight: boolean,
) {
  changeReply(visit, replyKeyOf(spaceId, taskId), (reply) => ({ ...reply, approving: inFlight }));
}

export function useMustWait(
  act: Parameters<typeof mustWaitFor>[0],
  visit: RakazoVisit,
  replyKey: string,
  phase: string,
  chat: TaskChat | null,
) {
  const acts = useStore(
    visit.replies,
    useShallow((replies) => {
      const { send, delivered, approving, answers } = replies[replyKey] ?? noReply;
      return { send, delivered, approving, answers };
    }),
  );
  return mustWaitFor(act, { asking: phase === "asking", chat }, acts);
}

const noReplies: RakazoVisit["replies"] = createStore(() => ({}));

export function useEveryOpenQuestionAnswered(
  visit: RakazoVisit | null,
  replyKey: string,
  chat: TaskChat | null,
) {
  const answers = useStore(
    visit?.replies ?? noReplies,
    (replies) => (replies[replyKey] ?? noReply).answers,
  );
  return everyOpenQuestionAnswered(chat, answers);
}

export function forgetVisit() {
  kept = null;
}
