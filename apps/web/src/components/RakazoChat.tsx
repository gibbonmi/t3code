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
import { T, useGT } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import { useRef, useState } from "react";
import { randomUUID } from "../lib/utils";
import { type AnswerStatus, RakazoQuestion } from "./RakazoQuestion";
import type { RakazoVisit, SavedReply } from "./RakazoVisit";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";
import { Textarea } from "./ui/textarea";

function Said({ name, text }: { name: string | null; text: string }) {
  return (
    <>
      {name && <p className="font-medium text-muted-foreground text-xs">{name}</p>}
      <p className="whitespace-pre-wrap">{text}</p>
    </>
  );
}

function AskedBefore({ question }: { question: Question }) {
  return (
    <div className="grid gap-1 border-s-2 ps-3">
      <p className="whitespace-pre-wrap">{question.text}</p>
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

/** One task's conversation, its open questions and the composer. */
export function RakazoChat({
  visit,
  workspaceId,
  project,
  task,
  chat,
  taskUrl,
  onChanged,
}: {
  visit: RakazoVisit;
  workspaceId: string;
  project: { name: string };
  task: { id: string; phase: string; bot: { name: string } };
  /** The newest read of this task's chat, or null when it failed or was not this chat. */
  chat: TaskChat | null;
  taskUrl: string;
  onChanged: () => void;
}) {
  const gt = useGT();
  const botName = task.bot.name;
  const replyKey = workspaceId + "\n" + task.id;
  const [saved, setSaved] = useState<SavedReply>(() => visit.replies.get(replyKey) ?? {});
  function save(change: SavedReply) {
    const next = { ...visit.replies.get(replyKey), ...change };
    visit.replies.set(replyKey, next);
    setSaved(next);
  }
  const [held, setHeld] = useState({ read: chat, shown: chat });
  if (chat && chat !== held.read) setHeld({ read: chat, shown: joinChat(held.shown, chat) });
  const { shown } = held;
  const [older, setOlder] = useState<"idle" | "reading" | "failed">("idle");
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [answered, setAnswered] = useState<{
    messageId: string;
    status: AnswerStatus | { kind: "sent" };
  } | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const questions = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);

  const draft = saved.text ?? "";
  const text = draft.trim();
  const { unsettled } = saved;
  const repeated = unsettled?.text === text ? unsettled : null;
  const unanswered = repeated !== null && !repeated.answered && !sending;
  const refusal = messageRefusal(task.phase, chat, text);

  function refusalWords(outcome: { kind: "refused" } | { kind: "rejected"; message: string }) {
    return outcome.kind === "rejected"
      ? outcome.message
      : gt`Rakazo denied access to ${{ repository: project.name }}`;
  }

  async function showOlder(target: TaskChat, before: number) {
    if (older === "reading") return;
    setOlder("reading");
    const page = await readOlderMessages(
      visit.rakazo,
      { spaceId: workspaceId, taskId: task.id, threadId: target.threadId },
      before,
    ).catch(() => null);
    setOlder(page ? "idle" : "failed");
    if (!page) return;
    setHeld((current) =>
      current.shown ? { ...current, shown: withOlderPage(current.shown, before, page) } : current,
    );
    // The button leaves with the last page, and its focus would leave with it.
    if (page.olderCursor === null) log.current?.focus({ preventScroll: true });
  }

  // Leaving the task does not cancel a message that was sent. Its outcome lands in the visit.
  async function send() {
    if (!chat || !text || refusal || sending) return;
    const clientNonce = repeated?.clientNonce ?? `t3:${randomUUID()}`;
    save({ unsettled: { text, clientNonce, answered: false } });
    setSending(true);
    setRefused(null);
    const outcome = await sendMessage(
      visit.rakazo,
      { spaceId: workspaceId, taskId: task.id, threadId: chat.threadId },
      text,
      clientNonce,
    ).catch(() => ({ kind: "failed" }) as const);
    setSending(false);
    if (outcome.kind === "failed") return;
    if (outcome.kind === "sent") {
      const typed = visit.replies.get(replyKey)?.text ?? "";
      save({ unsettled: undefined, ...(typed.trim() === text ? { text: "" } : {}) });
    } else {
      save({ unsettled: { text, clientNonce, answered: true } });
      setRefused(refusalWords(outcome));
    }
    onChanged();
  }

  async function answer(question: Question, next: Answer) {
    if (!shown || answered?.status.kind === "sending") return;
    const { messageId } = question;
    setAnswered({ messageId, status: { kind: "sending" } });
    const outcome = await answerQuestion(
      visit.rakazo,
      { spaceId: workspaceId, taskId: task.id, threadId: shown.threadId },
      question,
      next,
    ).catch(() => ({ kind: "failed" }) as const);
    if (outcome.kind === "sent" && questions.current?.contains(document.activeElement))
      composer.current?.focus({ preventScroll: true });
    setAnswered({
      messageId,
      status:
        outcome.kind === "sent" || outcome.kind === "failed"
          ? outcome
          : { kind: "rejected", message: refusalWords(outcome) },
    });
    onChanged();
  }

  function answerStatus({ messageId }: Question) {
    return answered?.messageId === messageId ? answered.status : null;
  }
  /** A refused answer keeps its card, so what was typed stays even once the question has closed. */
  function hasCard(question: Question) {
    const status = answerStatus(question)?.kind;
    if (question.state === "open") return status !== "sent";
    return (
      status === "sending" ||
      status === "rejected" ||
      (status === "failed" && question.state === "closed")
    );
  }
  const items = shown ? chatItems(shown) : [];
  const cards = items.flatMap((item) =>
    item.kind === "question" && hasCard(item.question) ? [item.question] : [],
  );
  const past = items.filter((item) => item.kind === "said" || !hasCard(item.question));
  const names = { you: gt`You`, bot: botName, system: "Rakazo" };
  function speakerOf(item: ChatItem | undefined) {
    if (!item) return null;
    return item.kind === "said" ? item.by : "bot";
  }
  const error = shown && chatError(shown);
  const olderCursor = shown?.olderCursor ?? null;

  return (
    <section
      aria-label={gt`Conversation with ${{ bot: botName }}`}
      className="grid grid-cols-1 gap-3 border-t pt-3 wrap-anywhere text-sm"
    >
      <h3 className="font-medium">
        <T>Conversation</T>
      </h3>
      {!chat && (
        <p role="status" className="flex items-start gap-1.5 text-warning-foreground">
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
                  aria-disabled={older === "reading" || undefined}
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
            {past.map((item, index) => {
              const by = speakerOf(item);
              const name = by && by !== speakerOf(past[index - 1]) ? names[by] : null;
              return (
                <div key={item.key} className="grid grid-cols-1 gap-1">
                  {item.kind === "said" ? (
                    <Said name={name} text={item.text} />
                  ) : (
                    <>
                      {name && <p className="font-medium text-muted-foreground text-xs">{name}</p>}
                      <AskedBefore question={item.question} />
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-start gap-1.5 text-destructive-foreground">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <p className="max-h-40 min-w-0 overflow-auto whitespace-pre-wrap">{error}</p>
        </div>
      )}
      {cards.length > 0 && (
        <div ref={questions} className="grid grid-cols-1 gap-3">
          {cards.map((question) => {
            const status = answerStatus(question);
            return (
              <RakazoQuestion
                key={question.messageId}
                question={question}
                botName={botName}
                taskUrl={taskUrl}
                draft={saved.answers?.[question.messageId]}
                status={status?.kind === "sent" ? null : status}
                onDraft={(next) =>
                  save({ answers: { ...saved.answers, [question.messageId]: next } })
                }
                onAnswer={(next) => void answer(question, next)}
              />
            );
          })}
        </div>
      )}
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
          ref={composer}
          aria-label={gt`Message ${{ bot: botName }}`}
          placeholder={gt`Ask ${{ bot: botName }} for changes, or reply`}
          rows={2}
          value={draft}
          readOnly={sending || refusal === "archived"}
          onChange={(event) => {
            save({ text: event.target.value });
            setRefused(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void send();
            }
          }}
        />
        {(refused ?? unanswered) && (
          <p role="alert" className="flex items-start gap-1.5 text-destructive-foreground">
            <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            {refused ?? <T>Rakazo didn't answer. A retry won't send it twice.</T>}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {refusal && (
            <p className="min-w-0 text-muted-foreground text-xs">
              {refusal === "archived" ? (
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
            aria-disabled={!text || refusal !== null || sending || undefined}
          >
            {sending ? (
              <>
                <Spinner />
                <T>Sending…</T>
              </>
            ) : unanswered ? (
              <T>Try again</T>
            ) : (
              <T>Send</T>
            )}
          </Button>
        </div>
      </form>
    </section>
  );
}
