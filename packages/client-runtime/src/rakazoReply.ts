import { chatItems, type FormDraft, type Question, type TaskChat } from "./rakazoChat.ts";

export type Refusal = { kind: "refused" } | { kind: "rejected"; message: string };
/** A failed write got no answer, so it may still have arrived. */
type Unanswered = { kind: "failed" };
type Sent = { kind: "sent" };
type Unsettled = { kind: "sending" } | Unanswered | Refusal;
export type Outcome = Sent | Unanswered | Refusal;
export type Attempt = Unsettled | Sent;

/**
 * Everything one person has typed or sent in one task's chat that Rakazo has not confirmed. A
 * result changes only the message or question it belongs to, whoever is looking.
 */
export type Reply = {
  text: string;
  /** The last message sent. The same words replay its key, so they can't arrive twice. */
  send: { text: string; clientNonce: string; status: Unsettled } | null;
  /** Both by the message that asks. */
  forms: Readonly<Record<string, FormDraft>>;
  answers: Readonly<Record<string, Attempt>>;
};

export const noReply: Reply = { text: "", send: null, forms: {}, answers: {} };

function without<Value>(entries: Readonly<Record<string, Value>>, key: string) {
  const { [key]: _, ...rest } = entries;
  return rest;
}

/** Unchanged while another message is in flight, since Rakazo keeps the order they arrive in. */
export function startSend(reply: Reply, newKey: string): Reply {
  const text = reply.text.trim();
  if (!text || reply.send?.status.kind === "sending") return reply;
  const clientNonce = reply.send?.text === text ? reply.send.clientNonce : newKey;
  return { ...reply, send: { text, clientNonce, status: { kind: "sending" } } };
}

export function settleSend(reply: Reply, clientNonce: string, outcome: Outcome): Reply {
  const { send } = reply;
  if (send?.clientNonce !== clientNonce) return reply;
  if (outcome.kind !== "sent") return { ...reply, send: { ...send, status: outcome } };
  return { ...reply, text: reply.text.trim() === send.text ? "" : reply.text, send: null };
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

/** Whether an answer has gone out to a question that this read still shows as open. */
export function isAnswering(chat: TaskChat, answers: Reply["answers"]) {
  return chatItems(chat).some((item) => {
    if (item.kind !== "question" || item.question.state !== "open") return false;
    const kind = answers[item.question.messageId]?.kind;
    return kind === "sending" || kind === "sent";
  });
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
