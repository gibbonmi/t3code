import {
  type Answer,
  answerQuestion,
  readOlderMessages,
  sendMessage,
} from "@t3tools/client-runtime/rakazo";
import {
  chatError,
  type ChatItem,
  chatItems,
  joinChat,
  messageRefusal,
  type Question,
  type TaskChat,
  withOlderPage,
} from "@t3tools/client-runtime/rakazo-chat";
import {
  dropAnswer,
  hasCard,
  noReply,
  type Reply,
  sendStatus,
  settleAnswer,
  settleSend,
  startAnswer,
  startSend,
} from "@t3tools/client-runtime/rakazo-reply";
import { T, useGT } from "gt-react";
import { CheckIcon, CircleAlertIcon } from "lucide-react";
import { type RefObject, useId, useRef, useState } from "react";
import { useStore } from "zustand";
import { randomUUID } from "../lib/utils";
import { BotText, RakazoQuestion, RefusalWords } from "./RakazoQuestion";
import { changeReply, replyKeyOf, type RakazoVisit, useMustWait } from "./RakazoVisit";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";
import { Textarea } from "./ui/textarea";

function PlanApproved({ planVersion }: { planVersion: number }) {
  const gt = useGT();
  return (
    <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
      <CheckIcon className="size-3.5 shrink-0" />
      {gt`You approved plan v${{ version: planVersion }}`}
    </p>
  );
}

function AskedBefore({ question }: { question: Question }) {
  return (
    <div className="grid gap-1 border-s-2 ps-3">
      <BotText text={question.text} />
      <p className="text-muted-foreground">
        {question.state === "closed" ? (
          <T>No longer waiting for an answer</T>
        ) : (
          <>
            <T>Answered</T>
            {question.answer && `: ${question.answer}`}
          </>
        )}
      </p>
    </div>
  );
}

type OpenTask = { id: string; phase: string; bot: { name: string } };

function Composer({
  visit,
  replyKey,
  workspaceId,
  project,
  task,
  chat,
  taskIsBusy,
  field,
  onChanged,
}: {
  visit: RakazoVisit;
  replyKey: string;
  workspaceId: string;
  project: { name: string };
  task: OpenTask;
  chat: TaskChat | null;
  taskIsBusy: boolean;
  field: RefObject<HTMLTextAreaElement | null>;
  onChanged: () => void;
}) {
  const gt = useGT();
  const reply = useStore(visit.replies, (replies) => replies[replyKey] ?? noReply);
  const botName = task.bot.name;
  const text = reply.text.trim();
  const status = sendStatus(reply);
  const sending = status?.kind === "sending";
  const refusal = messageRefusal(task.phase, chat, text);
  const mustWait = useMustWait("message", visit, replyKey, task.phase, chat) || taskIsBusy;

  async function send() {
    if (!chat || refusal || mustWait) return;
    const { before, after } = changeReply(visit, replyKey, (now) =>
      startSend(now, `t3:${randomUUID()}`, chat),
    );
    if (after === before || !after.send) return;
    const { clientNonce } = after.send;
    const outcome = await sendMessage(
      visit.rakazo,
      { spaceId: workspaceId, taskId: task.id, threadId: chat.threadId },
      after.send.text,
      clientNonce,
    ).catch(() => ({ kind: "failed" }) as const);
    changeReply(visit, replyKey, (now) => settleSend(now, clientNonce, outcome));
    if (outcome.kind !== "failed") onChanged();
  }

  return (
    <form
      aria-label={gt`Message ${{ bot: botName }}`}
      aria-busy={sending}
      className="grid grid-cols-1 gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Textarea
        ref={field}
        aria-label={gt`Message ${{ bot: botName }}`}
        placeholder={gt`Ask ${{ bot: botName }} for changes, or reply`}
        rows={2}
        value={reply.text}
        readOnly={sending || refusal === "archived"}
        onChange={(event) => {
          const typed = event.target.value;
          changeReply(visit, replyKey, (now) => ({ ...now, text: typed }));
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      {status && status.kind !== "sending" && (
        <p role="alert" className="flex items-start gap-1.5 text-destructive-foreground">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          {status.kind === "failed" ? (
            <T>Rakazo didn't answer. A retry won't send it twice.</T>
          ) : (
            <RefusalWords refusal={status} project={project} />
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {(refusal || (mustWait && text)) && (
          <p className="min-w-0 text-muted-foreground text-xs">
            {!refusal ? (
              <T>Available when the current work ends.</T>
            ) : refusal === "archived" ? (
              <T>This task is archived, so it takes no messages.</T>
            ) : refusal === "unread" ? (
              <T>Messages can be sent once the conversation is read.</T>
            ) : (
              <T>This message is too long for Rakazo.</T>
            )}
          </p>
        )}
        <Button
          type="submit"
          size="sm"
          className="ms-auto"
          aria-disabled={!text || refusal !== null || mustWait || sending || undefined}
        >
          {sending ? (
            <>
              <Spinner />
              <T>Sending…</T>
            </>
          ) : status?.kind === "failed" ? (
            <T>Try again</T>
          ) : (
            <T>Send</T>
          )}
        </Button>
      </div>
    </form>
  );
}

function speakerOf(item: ChatItem | undefined) {
  switch (item?.kind) {
    case "said":
      return item.by;
    case "question":
      return "bot";
    default:
      return null;
  }
}

function ItemBody({ item }: { item: ChatItem }) {
  switch (item.kind) {
    case "said":
      return item.by === "bot" ? (
        <BotText text={item.text} />
      ) : (
        <p className="whitespace-pre-wrap">{item.text}</p>
      );
    case "question":
      return <AskedBefore question={item.question} />;
    case "approval":
      return <PlanApproved planVersion={item.planVersion} />;
  }
}

function cardOf(item: ChatItem, answers: Reply["answers"]) {
  return item.kind === "question" && hasCard(item.question.state, answers[item.question.messageId])
    ? item.question
    : null;
}

function Messages({
  items,
  answers,
  botName,
}: {
  items: ReadonlyArray<ChatItem>;
  answers: Reply["answers"];
  botName: string;
}) {
  const gt = useGT();
  const names = { you: gt`You`, bot: botName, system: "Rakazo" };
  const past = items.filter((item) => !cardOf(item, answers));
  return past.map((item, index) => {
    const by = speakerOf(item);
    const name = by && by !== speakerOf(past[index - 1]) ? names[by] : null;
    return (
      <div key={item.key} className="grid grid-cols-1 gap-1">
        {name && <p className="font-medium text-muted-foreground text-xs">{name}</p>}
        <ItemBody item={item} />
      </div>
    );
  });
}

/** React Compiler doesn't cache this in render, where typing would work through every message. */
function withItems(shown: TaskChat | null) {
  return { shown, items: shown ? chatItems(shown) : [] };
}

export function RakazoChat({
  visit,
  workspaceId,
  project,
  task,
  chat: lastRead,
  unreachable,
  errorShownWithRetry,
  taskIsBusy,
  taskUrl,
  onChanged,
}: {
  visit: RakazoVisit;
  workspaceId: string;
  project: { name: string };
  task: OpenTask;
  /** The newest read of this task's chat, or null when it failed or was not this chat. */
  chat: TaskChat | null;
  unreachable: boolean;
  errorShownWithRetry: boolean;
  taskIsBusy: boolean;
  taskUrl: string;
  onChanged: () => void;
}) {
  const gt = useGT();
  const botName = task.bot.name;
  const replyKey = replyKeyOf(workspaceId, task.id);
  const forms = useStore(visit.replies, (replies) => (replies[replyKey] ?? noReply).forms);
  const answers = useStore(visit.replies, (replies) => (replies[replyKey] ?? noReply).answers);
  const chat = unreachable ? null : lastRead;
  const answerMustWait = useMustWait("answer", visit, replyKey, task.phase, chat);
  const [held, setHeld] = useState(() => ({ read: lastRead, pages: 1, ...withItems(lastRead) }));
  if (lastRead && lastRead !== held.read)
    setHeld({
      ...held,
      read: lastRead,
      ...withItems(joinChat(held.shown, lastRead, held.pages)),
    });
  const { shown, items } = held;
  const [older, setOlder] = useState<"idle" | "reading" | "failed">("idle");
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const unreadId = useId();

  async function showOlder(target: TaskChat, before: number) {
    if (!chat || older === "reading") return;
    const focused = document.activeElement;
    setOlder("reading");
    // Counted before it arrives, so a message that comes in first leaves no gap in front of it.
    setHeld((current) => ({ ...current, pages: current.pages + 1 }));
    const page = await readOlderMessages(
      visit.rakazo,
      { spaceId: workspaceId, taskId: task.id, threadId: target.threadId },
      before,
    ).catch(() => null);
    setOlder(page ? "idle" : "failed");
    setHeld((current) =>
      page
        ? {
            ...current,
            ...withItems(current.shown && withOlderPage(current.shown, before, page)),
          }
        : { ...current, pages: current.pages - 1 },
    );
    // The button leaves with the last page, and its focus would leave with it.
    if (page?.olderCursor === null && document.activeElement === focused)
      log.current?.focus({ preventScroll: true });
  }

  async function answer(question: Question, next: Answer, card: HTMLElement | null) {
    if (!chat) return;
    const { messageId } = question;
    const { before, after } = changeReply(visit, replyKey, (now) => startAnswer(now, messageId));
    if (after === before) return;
    const outcome = await answerQuestion(
      visit.rakazo,
      { spaceId: workspaceId, taskId: task.id, threadId: chat.threadId },
      question,
      next,
    ).catch(() => ({ kind: "failed" }) as const);
    if (outcome.kind === "sent") leaveCard(card);
    changeReply(visit, replyKey, (now) => settleAnswer(now, messageId, outcome));
    onChanged();
  }

  function leaveCard(card: HTMLElement | null) {
    if (card?.contains(document.activeElement)) composer.current?.focus({ preventScroll: true });
  }

  const cards = items.flatMap((item) => cardOf(item, answers) ?? []);
  const messages = <Messages items={items} answers={answers} botName={botName} />;
  const error = shown && !errorShownWithRetry && chatError(shown);
  const olderCursor = shown?.olderCursor ?? null;

  return (
    <section
      aria-label={gt`Conversation with ${{ bot: botName }}`}
      className="grid grid-cols-1 gap-3 border-t pt-3 wrap-anywhere text-sm"
    >
      <h3 className="font-medium">
        <T>Conversation</T>
      </h3>
      {!lastRead && (
        <p id={unreadId} role="status" className="flex items-start gap-1.5 text-warning-foreground">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <T>This conversation couldn't be read. Refresh to try again.</T>
        </p>
      )}
      {shown && (
        // Reversed, the browser itself stays at the newest message and holds the place of a reader
        // who scrolled up.
        <div
          ref={log}
          role="log"
          tabIndex={0}
          aria-label={gt`Messages with ${{ bot: botName }}`}
          className="flex max-h-96 flex-col-reverse overflow-y-auto rounded-lg bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="grid grid-cols-1 gap-3 p-3">
            {olderCursor !== null && (
              <div className="grid justify-items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-disabled={!chat || older === "reading" || undefined}
                  aria-describedby={lastRead ? undefined : unreadId}
                  onClick={() => void showOlder(shown, olderCursor)}
                >
                  {older === "reading" && <Spinner />}
                  <T>Show older messages</T>
                </Button>
                {older === "failed" && (
                  <p role="alert" className="text-destructive-foreground">
                    <T>Older messages couldn't be read.</T>
                  </p>
                )}
              </div>
            )}
            {!items.length && (
              <p className="text-muted-foreground">
                <T>No messages yet</T>
              </p>
            )}
            {messages}
          </div>
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-start gap-1.5 text-destructive-foreground">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <p className="max-h-40 min-w-0 overflow-auto whitespace-pre-wrap">{error}</p>
        </div>
      )}
      {cards.map((question) => {
        const { messageId } = question;
        return (
          <RakazoQuestion
            key={messageId}
            question={question}
            botName={botName}
            project={project}
            taskUrl={taskUrl}
            waitsFor={!chat ? "chat" : answerMustWait ? "work" : null}
            draft={forms[messageId]}
            answer={answers[messageId]}
            onDraft={(draft) =>
              changeReply(visit, replyKey, (now) => ({
                ...now,
                forms: { ...now.forms, [messageId]: draft },
              }))
            }
            onAnswer={(next, card) => void answer(question, next, card)}
            onDismiss={(card) => {
              leaveCard(card);
              changeReply(visit, replyKey, (now) => dropAnswer(now, messageId));
            }}
          />
        );
      })}
      <Composer
        visit={visit}
        replyKey={replyKey}
        workspaceId={workspaceId}
        project={project}
        task={task}
        chat={chat}
        taskIsBusy={taskIsBusy}
        field={composer}
        onChanged={onChanged}
      />
    </section>
  );
}
