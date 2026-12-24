import {
  chatItems,
  newestPrompt,
  type FormDraft,
  type Question,
  type TaskChat,
} from "./rakazoChat.ts";

export type Refusal = { kind: "refused" } | { kind: "rejected"; message: string };
/** A failed write got no answer, so it may still have arrived. */
type Unanswered = { kind: "failed" };
type Sent = { kind: "sent" };
type Unsettled = { kind: "sending" } | Unanswered | Refusal;
export type Outcome = Sent | Unanswered | Refusal;
export type Attempt = Unsettled | Sent;

/** The newest prompt the page had read when a message was first sent. */
type SentAfter = { after: number | null };

/**
 * Everything one person has typed or sent in one task's chat that Rakazo has not confirmed. A
 * result changes only the message or question it belongs to, whoever is looking.
 */
export type Reply = {
  text: string;
  /** The last message sent. The same words replay its key, so they can't arrive twice. */
  send: ({ text: string; clientNonce: string; status: Unsettled } & SentAfter) | null;
  /** The last message Rakazo took, which a read may not show yet. */
  delivered: SentAfter | null;
  approving: boolean;
  /** Both by the message that asks. */
  forms: Readonly<Record<string, FormDraft>>;
  answers: Readonly<Record<string, Attempt>>;
};

export const noReply: Reply = {
  text: "",
  send: null,
  delivered: null,
  approving: false,
  forms: {},
  answers: {},
};

function without<Value>(entries: Readonly<Record<string, Value>>, key: string) {
  const { [key]: _, ...rest } = entries;
  return rest;
}

/** Unchanged while another message is in flight, since Rakazo keeps the order they arrive in. */
export function startSend(reply: Reply, newKey: string, chat: TaskChat): Reply {
  const text = reply.text.trim();
  if (!text || reply.send?.status.kind === "sending") return reply;
  const { clientNonce, after } =
    reply.send?.text === text ? reply.send : { clientNonce: newKey, after: newestPrompt(chat) };
  return { ...reply, send: { text, clientNonce, after, status: { kind: "sending" } } };
}

export function settleSend(reply: Reply, clientNonce: string, outcome: Outcome): Reply {
  const { send } = reply;
  if (send?.clientNonce !== clientNonce) return reply;
  if (outcome.kind !== "sent") return { ...reply, send: { ...send, status: outcome } };
  return {
    ...reply,
    text: reply.text.trim() === send.text ? "" : reply.text,
    send: null,
    delivered: { after: send.after },
  };
}

export function sendStatus({ text, send }: Reply) {
  return send && (send.status.kind === "sending" || send.text === text.trim()) ? send.status : null;
}

/** Rakazo takes each question's answer on its own, so none waits for another. */
export function startAnswer(reply: Reply, messageId: string): Reply {
  const kind = reply.answers[messageId]?.kind;
  if (kind === "sending" || kind === "sent") return reply;
  return { ...reply, answers: { ...reply.answers, [messageId]: { kind: "sending" } } };
}

export function settleAnswer(reply: Reply, messageId: string, outcome: Outcome): Reply {
  return {
    ...reply,
    forms: outcome.kind === "sent" ? without(reply.forms, messageId) : reply.forms,
    answers: { ...reply.answers, [messageId]: outcome },
  };
}

export function dropAnswer(reply: Reply, messageId: string): Reply {
  return {
    ...reply,
    forms: without(reply.forms, messageId),
    answers: without(reply.answers, messageId),
  };
}

type Acts = Pick<Reply, "send" | "delivered" | "approving" | "answers">;

function isSome(answers: Reply["answers"], kind: Attempt["kind"]) {
  return Object.values(answers).some((answer) => answer.kind === kind);
}

/** For each question `chat` still shows as open, whether Rakazo has taken its answer. */
function openQuestionsTaken(chat: TaskChat | null, answers: Reply["answers"]) {
  if (!chat || !isSome(answers, "sent")) return [];
  return chatItems(chat).flatMap((item) =>
    item.kind === "question" && item.question.state === "open"
      ? [answers[item.question.messageId]?.kind === "sent"]
      : [],
  );
}

/** Whether the bot has every answer that `chat` still shows it waiting for. */
export function hasAnswers(chat: TaskChat | null, answers: Reply["answers"]) {
  const taken = openQuestionsTaken(chat, answers);
  return taken.length > 0 && taken.every(Boolean);
}

function isAnswering(chat: TaskChat | null, answers: Reply["answers"]) {
  return isSome(answers, "sending") || openQuestionsTaken(chat, answers).some(Boolean);
}

function isMessaging(chat: TaskChat | null, { send, delivered }: Acts) {
  if (send?.status.kind === "sending") return true;
  return chat !== null && delivered !== null && newestPrompt(chat) === delivered.after;
}

/**
 * Whether an act waits for another one. An answer or a message resumes a bot that asks, and one
 * that resumes before its approval lands can't write and is never told that it may. An answer and a
 * message stay on their way until `chat` shows what they did.
 */
export function mustWaitFor(
  act: "approve" | "answer" | "message",
  { asking, chat }: { asking: boolean; chat: TaskChat | null },
  acts: Acts,
) {
  if (!asking) return false;
  return (
    acts.approving ||
    (act !== "answer" && isAnswering(chat, acts.answers)) ||
    (act !== "message" && isMessaging(chat, acts))
  );
}

/** A refused answer keeps its card, so what was typed stays even once the question has closed. */
export function hasCard(state: Question["state"], answer: Attempt | undefined) {
  switch (answer?.kind) {
    case "sent":
      return false;
    case "failed":
      return state !== "answered";
    case "sending":
    case "refused":
    case "rejected":
      return true;
    case undefined:
      return state === "open";
  }
}
