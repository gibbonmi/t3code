import { DateTime, Schema } from "effect";

const Run = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  error: Schema.optional(Schema.NullOr(Schema.String)),
});
const pageFields = {
  threadId: Schema.String,
  messages: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      seq: Schema.Number,
      role: Schema.String,
      runId: Schema.optional(Schema.String),
      blocks: Schema.Array(Schema.Unknown),
    }),
  ),
  olderCursor: Schema.NullOr(Schema.Number),
};
const isPage = Schema.is(Schema.Struct(pageFields));
const Thread = Schema.Struct({
  ...pageFields,
  spaceId: Schema.String,
  botId: Schema.String,
  /** The newest run while it is open or once it has failed. */
  run: Schema.NullOr(Run),
  activeRuns: Schema.optional(Schema.Array(Run)),
});
const isThread = Schema.is(Thread);

const fieldBase = {
  name: Schema.String,
  label: Schema.String,
  description: Schema.optional(Schema.String),
  required: Schema.Boolean,
};
const Field = Schema.Union([
  Schema.Struct({
    ...fieldBase,
    type: Schema.Literal("text"),
    format: Schema.optional(Schema.Literals(["email", "uri", "date", "date-time"])),
    minLength: Schema.optional(Schema.Number),
    maxLength: Schema.Number,
    default: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    ...fieldBase,
    type: Schema.Literal("number"),
    integer: Schema.Boolean,
    minimum: Schema.optional(Schema.Number),
    maximum: Schema.optional(Schema.Number),
    default: Schema.optional(Schema.Number),
  }),
  Schema.Struct({
    ...fieldBase,
    type: Schema.Literal("boolean"),
    default: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    ...fieldBase,
    type: Schema.Literal("choice"),
    options: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
    default: Schema.optional(Schema.String),
  }),
]);
export type QuestionField = typeof Field.Type;

const isTextBlock = Schema.is(Schema.Struct({ kind: Schema.Literal("text"), text: Schema.String }));
const isAskBlock = Schema.is(
  Schema.Struct({
    kind: Schema.Literal("ask"),
    text: Schema.String,
    detail: Schema.optional(Schema.String),
    input: Schema.optional(Schema.String),
    outgoingDraft: Schema.optional(Schema.Unknown),
    approvalEffectId: Schema.optional(Schema.String),
    status: Schema.optional(Schema.String),
    answer: Schema.optional(Schema.String),
    dismissed: Schema.optional(Schema.Boolean),
    expired: Schema.optional(Schema.Boolean),
    actions: Schema.optional(
      Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
    ),
  }),
);
const isToolQuestionBlock = Schema.is(
  Schema.Struct({
    kind: Schema.Literal("tool_question"),
    question: Schema.Struct({
      source: Schema.String,
      message: Schema.String,
      fields: Schema.Array(Field),
    }),
    status: Schema.String,
  }),
);

/** One task's own chat as Rakazo last read it, oldest message first. */
export type TaskChat = Omit<typeof Thread.Type, "spaceId" | "botId">;
export type ChatOwner = { spaceId: string; threadId: string; botId: string };

function bySeq<Message extends { seq: number }>(messages: ReadonlyArray<Message>) {
  return [...messages].sort((left, right) => left.seq - right.seq);
}

/** Null for anything but the expected task's own chat. */
export function taskChat(expected: ChatOwner, read: unknown): TaskChat | null {
  if (
    !isThread(read) ||
    read.spaceId !== expected.spaceId ||
    read.threadId !== expected.threadId ||
    read.botId !== expected.botId
  )
    return null;
  return { ...read, messages: bySeq(read.messages) };
}

/** Keeps the older messages already on screen when a new read of the latest page arrives. */
export function joinChat(held: TaskChat | null, latest: TaskChat): TaskChat {
  const oldest = latest.messages[0];
  const newestHeld = held?.messages.at(-1);
  if (
    latest.olderCursor === null ||
    held?.threadId !== latest.threadId ||
    !oldest ||
    !newestHeld ||
    // More than a page arrived in between, so joining would hide the gap.
    newestHeld.seq < oldest.seq
  )
    return latest;
  const kept = held.messages.filter((message) => message.seq < oldest.seq);
  if (!kept.length) return latest;
  return {
    ...latest,
    messages: [...kept, ...latest.messages],
    olderCursor: held.olderCursor,
  };
}

export type OlderPage = Pick<TaskChat, "messages" | "olderCursor">;

/** Null for a page of any other chat. */
export function olderPage(threadId: string, read: unknown): OlderPage | null {
  return isPage(read) && read.threadId === threadId
    ? { messages: bySeq(read.messages), olderCursor: read.olderCursor }
    : null;
}

/** Puts the page read before `before` in front, unless the chat's start has moved since. */
export function withOlderPage(chat: TaskChat, before: number, page: OlderPage): TaskChat {
  if (chat.olderCursor !== before) return chat;
  const older = page.messages.filter((message) => message.seq < before);
  return { ...chat, messages: [...older, ...chat.messages], olderCursor: page.olderCursor };
}

function openRuns(chat: TaskChat) {
  return chat.activeRuns ?? [];
}

export function chatState(chat: TaskChat | null) {
  const runs = chat ? openRuns(chat) : [];
  if (runs.some(({ status }) => status === "waiting_input" || status === "waiting_takeover"))
    return "asking";
  return runs.length ? "working" : null;
}

/** Why the newest run failed, in Rakazo's words. */
export function chatError(chat: TaskChat) {
  return chat.run?.status === "failed" ? (chat.run.error ?? null) : null;
}

export type Question = {
  messageId: string;
  runId: string;
  text: string;
  detail: string | null;
  /** Rakazo refuses an answer to a question that is not open. */
  state: "open" | "answered" | "closed";
  answer: string | null;
  asks:
    | {
        kind: "prompt";
        choices: ReadonlyArray<{ id: string; label: string }>;
        /** An approval takes only its own choices. */
        ownWords: boolean;
      }
    | { kind: "form"; source: string; fields: ReadonlyArray<QuestionField> }
    /** A password, or a draft whose recipient this page can't show. */
    | { kind: "elsewhere" };
};
export type ChatItem = { key: string } & (
  | { kind: "said"; by: "you" | "bot" | "system"; text: string }
  | { kind: "question"; question: Question }
);

function speaker(role: string) {
  if (role === "user") return "you";
  return role === "bot" ? "bot" : "system";
}

function questionIn(
  block: unknown,
  message: TaskChat["messages"][number],
  runs: ReadonlyArray<typeof Run.Type>,
): Question | null {
  const { id: messageId, runId } = message;
  const waits = (status: string) => runs.some((run) => run.id === runId && run.status === status);
  if (isAskBlock(block)) {
    const elsewhere = block.input === "secret" || block.outgoingDraft !== undefined;
    const choices = block.actions ?? [];
    const unanswerable = block.dismissed || block.expired;
    const chosen = choices.find(({ id }) => id === block.answer)?.label ?? block.answer ?? null;
    return {
      messageId,
      runId: runId ?? "",
      text: block.text,
      detail: block.detail ?? null,
      state: unanswerable
        ? "closed"
        : block.status === "answered"
          ? "answered"
          : waits("waiting_input")
            ? "open"
            : "closed",
      answer: elsewhere || unanswerable ? null : chosen,
      asks: elsewhere
        ? { kind: "elsewhere" }
        : { kind: "prompt", choices, ownWords: block.approvalEffectId === undefined },
    };
  }
  if (!isToolQuestionBlock(block)) return null;
  const { source, message: text, fields } = block.question;
  return {
    messageId,
    runId: runId ?? "",
    text,
    detail: null,
    state:
      block.status === "accepted" || block.status === "declined"
        ? "answered"
        : // The tool's call waits for this answer, so its run is still running.
          block.status === "pending" && waits("running")
          ? "open"
          : "closed",
    answer: null,
    asks: { kind: "form", source, fields },
  };
}

/** What was said and asked, oldest first. Steps, tool calls and files stay in Rakazo. */
export function chatItems(chat: TaskChat): ChatItem[] {
  const runs = openRuns(chat);
  return chat.messages.flatMap((message) =>
    message.blocks.flatMap((block, index): ChatItem[] => {
      const key = `${message.id}:${index}`;
      if (isTextBlock(block)) {
        const text = block.text.trim();
        return text ? [{ key, kind: "said", by: speaker(message.role), text }] : [];
      }
      const question = questionIn(block, message, runs);
      return question ? [{ key, kind: "question", question }] : [];
    }),
  );
}

export const MESSAGE_LIMIT = 100_000;

/** Why Rakazo would not take this message now. It takes one in any other state, also mid-run. */
export function messageRefusal(phase: string, chat: TaskChat | null, text: string) {
  if (phase === "archived") return "archived";
  if (!chat) return "unread";
  return text.length > MESSAGE_LIMIT ? "too_long" : null;
}

/** A form while it is filled in. Numbers and times stay as typed until it is sent. */
export type FormDraft = Readonly<Record<string, string | boolean>>;

export type FormValues = Readonly<Record<string, string | number | boolean>>;

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** What a form starts with: the tool's own defaults, and nothing for a field that has none. */
export function formDraft(fields: ReadonlyArray<QuestionField>): FormDraft {
  return Object.fromEntries(
    fields.flatMap((field): Array<[string, string | boolean]> => {
      if (field.type === "boolean")
        return field.default !== undefined || field.required
          ? [[field.name, field.default ?? false]]
          : [];
      if (field.default === undefined) return [];
      // The browser's picker shows no other form of a time, so another default must not go unseen.
      if (field.type === "text" && field.format === "date-time" && !LOCAL_TIME.test(field.default))
        return [];
      return [[field.name, String(field.default)]];
    }),
  );
}

/** The values as Rakazo checks them: empty fields left out, numbers parsed, times with a zone. */
export function formValues(fields: ReadonlyArray<QuestionField>, draft: FormDraft): FormValues {
  return Object.fromEntries(
    fields.flatMap((field): Array<[string, string | number | boolean]> => {
      const value = draft[field.name];
      if (value === undefined || value === "") return [];
      if (field.type === "number") return [[field.name, Number(value)]];
      if (field.type === "text" && field.format === "date-time")
        return [
          // DateTime reads a time without a zone as UTC, and the picker's time is local.
          [field.name, DateTime.formatIso(DateTime.makeUnsafe(Date.parse(String(value))))],
        ];
      return [[field.name, value]];
    }),
  );
}
