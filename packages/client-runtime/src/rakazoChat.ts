import { DateTime, Schema } from "effect";

const Run = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  error: Schema.optional(Schema.NullOr(Schema.String)),
  trigger: Schema.optional(Schema.String),
  retryable: Schema.optional(Schema.Boolean),
});
const pageFields = {
  threadId: Schema.String,
  messages: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      seq: Schema.Number,
      role: Schema.String,
      runId: Schema.optional(Schema.String),
      createdAt: Schema.String,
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

export type TaskChat = Omit<typeof Thread.Type, "spaceId" | "botId"> & {
  approvals: ReadonlyArray<PlanApproved>;
};
type PlanApproved = { planVersion: number; status: string; grantedAt: string };
export type TaskRun = typeof Run.Type;
export type ChatOwner = { spaceId: string; threadId: string; botId: string };

function bySeq<Message extends { seq: number }>(messages: ReadonlyArray<Message>) {
  return [...messages].sort((left, right) => left.seq - right.seq);
}

export function taskChat(
  expected: ChatOwner,
  read: unknown,
  approvals: ReadonlyArray<PlanApproved>,
): TaskChat | null {
  if (
    !isThread(read) ||
    read.spaceId !== expected.spaceId ||
    read.threadId !== expected.threadId ||
    read.botId !== expected.botId
  )
    return null;
  return { ...read, messages: bySeq(read.messages), approvals };
}

/** The most messages Rakazo sends in one read of a chat. */
const PAGE_SIZE = 100;

/** Holds at most `pages` pages: the newest and each older one asked for. */
export function joinChat(held: TaskChat | null, latest: TaskChat, pages: number): TaskChat {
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
  const before = held.messages.filter((message) => message.seq < oldest.seq);
  const room = Math.max(0, pages * PAGE_SIZE - latest.messages.length);
  const kept = before.slice(Math.max(0, before.length - room));
  const [first] = kept;
  if (!first) return latest;
  return {
    ...latest,
    messages: [...kept, ...latest.messages],
    olderCursor: kept.length < before.length ? first.seq : held.olderCursor,
  };
}

export type OlderPage = Pick<TaskChat, "messages" | "olderCursor">;

export function olderPage(threadId: string, read: unknown): OlderPage | null {
  return isPage(read) && read.threadId === threadId
    ? { messages: bySeq(read.messages), olderCursor: read.olderCursor }
    : null;
}

export function withOlderPage(chat: TaskChat, before: number, page: OlderPage): TaskChat {
  if (chat.olderCursor !== before) return chat;
  const older = page.messages.filter((message) => message.seq < before);
  return { ...chat, messages: [...older, ...chat.messages], olderCursor: page.olderCursor };
}

function openRuns(chat: TaskChat) {
  return chat.activeRuns ?? [];
}

export function newestPrompt(chat: TaskChat) {
  return chat.messages.findLast(({ role }) => role === "user")?.seq ?? null;
}

export function chatState(chat: TaskChat | null) {
  const runs = chat ? openRuns(chat) : [];
  if (runs.some(({ status }) => status === "waiting_input" || status === "waiting_takeover"))
    return "asking";
  return runs.length ? "working" : null;
}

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
  | { kind: "approval"; planVersion: number }
);

export function goAhead(planVersion: number) {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- the bot reads it; Rakazo's own client sends the same words
  return `Plan v${planVersion} is approved. Continue implementing the approved plan.`;
}

/**
 * Whether a chat holds the go-ahead of an approval made when `promptSeq` was its newest prompt.
 * With no prompt known, an older go-ahead for the same version can't be told from this one.
 */
export function hasGoAhead(
  chat: TaskChat,
  { planVersion, promptSeq }: { planVersion: number; promptSeq: number | null },
) {
  return chat.messages.some(
    ({ role, seq, blocks }) =>
      role === "user" &&
      promptSeq !== null &&
      seq > promptSeq &&
      blocks.some((block) => isTextBlock(block) && block.text.trim() === goAhead(planVersion)),
  );
}

function speaker(role: string) {
  if (role === "user") return "you";
  return role === "bot" ? "bot" : "system";
}

type AskBlock = {
  status?: string | undefined;
  dismissed?: boolean | undefined;
  expired?: boolean | undefined;
};

function askState(block: AskBlock, runWaits: boolean) {
  if (block.dismissed || block.expired) return "closed";
  if (block.status === "answered") return "answered";
  return runWaits ? "open" : "closed";
}

// The tool's call waits for this answer, so its run is still running.
function toolQuestionState(status: string, running: boolean) {
  if (status === "accepted" || status === "declined") return "answered";
  return status === "pending" && running ? "open" : "closed";
}

function questionIn(
  block: unknown,
  message: TaskChat["messages"][number],
  runs: ReadonlyArray<typeof Run.Type>,
): Question | null {
  const { id: messageId, runId } = message;
  const runIs = (status: string) => runs.some((run) => run.id === runId && run.status === status);
  if (isAskBlock(block)) {
    const elsewhere = block.input === "secret" || block.outgoingDraft !== undefined;
    const choices = block.actions ?? [];
    const state = askState(block, runIs("waiting_input"));
    const chosen = choices.find(({ id }) => id === block.answer)?.label ?? block.answer ?? null;
    return {
      messageId,
      runId: runId ?? "",
      text: block.text,
      detail: block.detail ?? null,
      state,
      answer: !elsewhere && state === "answered" ? chosen : null,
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
    state: toolQuestionState(block.status, runIs("running")),
    answer: null,
    asks: { kind: "form", source, fields },
  };
}

function itemsIn(message: TaskChat["messages"][number], chat: TaskChat): ChatItem[] {
  return message.blocks.flatMap((block, index): ChatItem[] => {
    const key = `${message.id}:${index}`;
    if (isTextBlock(block)) {
      const text = block.text.trim();
      if (!text) return [];
      const by = speaker(message.role);
      // Rakazo returns no nonce with a message, so match its exact words to a recorded approval.
      const approval =
        by === "you"
          ? chat.approvals.find(({ planVersion }) => text === goAhead(planVersion))
          : undefined;
      return approval
        ? [{ key, kind: "approval", planVersion: approval.planVersion }]
        : [{ key, kind: "said", by, text }];
    }
    const question = questionIn(block, message, openRuns(chat));
    return question ? [{ key, kind: "question", question }] : [];
  });
}

export function chatItems(chat: TaskChat): ChatItem[] {
  const byMessage = chat.messages.map((message) => itemsIn(message, chat));
  const wentAhead = new Set(
    byMessage.flat().flatMap((item) => (item.kind === "approval" ? [item.planVersion] : [])),
  );
  // An approval beside a question sends no go-ahead, so only its grant says when it was made.
  for (const { planVersion, status, grantedAt } of chat.approvals) {
    if (status === "invalidated" || wentAhead.has(planVersion)) continue;
    const before = chat.messages.findLastIndex(
      ({ createdAt }) => Date.parse(createdAt) <= Date.parse(grantedAt),
    );
    byMessage[before]?.push({ key: `approval:${grantedAt}`, kind: "approval", planVersion });
  }
  return byMessage.flat();
}

const MESSAGE_LIMIT = 100_000;

/** Why Rakazo would not take this message now. It takes one in any other state, also mid-run. */
export function messageRefusal(phase: string, chat: TaskChat | null, text: string) {
  if (phase === "archived") return "archived";
  if (!chat) return "unread";
  return text.length > MESSAGE_LIMIT ? "too_long" : null;
}

export type FormDraft = Readonly<Record<string, string | boolean>>;

export type FormValues = Readonly<Record<string, string | number | boolean>>;

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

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

export function formValues(fields: ReadonlyArray<QuestionField>, draft: FormDraft): FormValues {
  return Object.fromEntries(
    fields.flatMap((field): Array<[string, string | number | boolean]> => {
      const value = draft[field.name];
      if (value === undefined || value === "") return [];
      if (field.type === "number") return [[field.name, Number(value)]];
      if (field.type === "text" && field.format === "date-time") {
        // DateTime reads a time without a zone as UTC, and the picker's time is local.
        const time = Date.parse(String(value));
        // Rakazo refuses a time that can't be read and names its field.
        if (!Number.isNaN(time))
          return [[field.name, DateTime.formatIso(DateTime.makeUnsafe(time))]];
      }
      return [[field.name, value]];
    }),
  );
}
