import type { Answer } from "@t3tools/client-runtime/rakazo";
import {
  type FormDraft,
  formDraft,
  formValues,
  type Question,
  type QuestionField,
} from "@t3tools/client-runtime/rakazo-chat";
import type { Attempt, Refusal } from "@t3tools/client-runtime/rakazo-reply";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, CircleAlertIcon } from "lucide-react";
import { useId, useRef } from "react";
import ChatMarkdown from "./ChatMarkdown";
import { MESSAGE_HEADING_LEVEL } from "./chat/TimelineRowParts";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { Spinner } from "./ui/spinner";
import { Textarea } from "./ui/textarea";

const INPUT_TYPES = { email: "email", uri: "url", date: "date", "date-time": "datetime-local" };
const OWN_WORDS = "words";

export function BotText({ text }: { text: string }) {
  return (
    <ChatMarkdown
      text={text}
      // A Rakazo bot's paths name no folder T3 can open.
      cwd={undefined}
      parseRawHtml={false}
      lineBreaks={shouldPreserveAssistantLineBreaks(text)}
      headingLevelOffset={MESSAGE_HEADING_LEVEL}
    />
  );
}

export function RefusalWords({
  refusal,
  project,
}: {
  refusal: Refusal;
  project: { name: string };
}) {
  const gt = useGT();
  return refusal.kind === "rejected"
    ? refusal.message
    : gt`Rakazo denied access to ${{ repository: project.name }}`;
}

function QuestionFieldInput({
  field,
  value,
  readOnly,
  onChange,
}: {
  field: QuestionField;
  value: string | boolean | undefined;
  readOnly: boolean;
  onChange: (value: string | boolean) => void;
}) {
  const gt = useGT();
  const id = useId();
  const description = field.description && (
    <p id={id + "-description"} className="text-muted-foreground text-xs">
      {field.description}
    </p>
  );
  const describedBy = field.description ? id + "-description" : undefined;
  if (field.type === "boolean")
    return (
      <div className="grid gap-1">
        <label className="flex items-start gap-2">
          <Checkbox
            checked={value === true}
            readOnly={readOnly}
            aria-describedby={describedBy}
            onCheckedChange={onChange}
          />
          {field.label}
        </label>
        {description}
      </div>
    );
  if (field.type === "choice") {
    const options = field.required
      ? field.options
      : [{ value: "", label: gt`None` }, ...field.options];
    return (
      <div className="grid gap-1">
        <span id={id}>{field.label}</span>
        <Select
          items={[...options]}
          value={typeof value === "string" ? value : null}
          readOnly={readOnly}
          onValueChange={(next) => onChange(next ?? "")}
        >
          <SelectTrigger size="sm" aria-labelledby={id} aria-describedby={describedBy}>
            <SelectValue placeholder={gt`Choose…`} />
          </SelectTrigger>
          <SelectPopup className="max-w-[calc(100vw-1rem)] wrap-anywhere">
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        {description}
      </div>
    );
  }
  return (
    <div className="grid gap-1">
      <label htmlFor={id}>{field.label}</label>
      <Input
        id={id}
        required={field.required}
        readOnly={readOnly}
        aria-describedby={describedBy}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value)}
        {...(field.type === "number"
          ? {
              type: "number",
              // The browser counts steps from `min`, so whole numbers need a whole one.
              min:
                field.integer && field.minimum !== undefined
                  ? Math.ceil(field.minimum)
                  : field.minimum,
              max: field.maximum,
              step: field.integer ? 1 : "any",
            }
          : {
              type: field.format ? INPUT_TYPES[field.format] : "text",
              minLength: field.minLength,
              maxLength: field.maxLength,
            })}
      />
      {description}
    </div>
  );
}

export function RakazoQuestion({
  question,
  botName,
  project,
  taskUrl,
  waitsFor,
  draft,
  answer: status,
  onDraft,
  onAnswer,
  onDismiss,
}: {
  question: Question;
  botName: string;
  project: { name: string };
  taskUrl: string;
  waitsFor: "chat" | "work" | null;
  draft: FormDraft | undefined;
  answer: Attempt | undefined;
  onDraft: (draft: FormDraft) => void;
  onAnswer: (answer: Answer, card: HTMLElement | null) => void;
  onDismiss: (card: HTMLElement | null) => void;
}) {
  const gt = useGT();
  const titleId = useId();
  const card = useRef<HTMLElement>(null);
  const { asks } = question;
  const busy = status?.kind === "sending";
  const off = busy || waitsFor !== null || question.state !== "open";
  const form = asks.kind === "form" ? (draft ?? formDraft(asks.fields)) : {};
  const words = typeof draft?.[OWN_WORDS] === "string" ? draft[OWN_WORDS] : "";
  function answer(next: Answer) {
    if (!off) onAnswer(next, card.current);
  }
  function answerInWords() {
    const text = words.trim();
    if (text) answer({ kind: "words", text });
  }
  return (
    <section
      ref={card}
      aria-labelledby={titleId}
      aria-busy={busy}
      className="grid grid-cols-1 gap-3 rounded-xl border border-primary/40 p-3 wrap-anywhere text-sm"
    >
      <h3 id={titleId} className="font-medium">
        {gt`${{ bot: botName }} needs your answer`}
      </h3>
      {asks.kind === "form" && <p className="text-muted-foreground text-xs">{asks.source}</p>}
      {asks.kind === "form" ? (
        <p className="whitespace-pre-wrap">{question.text}</p>
      ) : (
        <BotText text={question.text} />
      )}
      {question.detail && (
        <pre
          tabIndex={0}
          className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs"
        >
          {question.detail}
        </pre>
      )}
      {asks.kind === "prompt" && asks.choices.length > 0 && (
        <div className="grid justify-items-start gap-2">
          {asks.choices.map((choice) => (
            <Button
              key={choice.id}
              variant="outline"
              size="sm-multiline"
              aria-disabled={off || undefined}
              onClick={() => answer({ kind: "words", text: choice.id })}
            >
              {choice.label}
            </Button>
          ))}
        </div>
      )}
      {asks.kind === "prompt" && asks.ownWords && (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            answerInWords();
          }}
        >
          <Textarea
            aria-label={gt`Your answer`}
            placeholder={asks.choices.length > 0 ? gt`Something else` : gt`Your answer`}
            rows={1}
            value={words}
            readOnly={busy}
            onChange={(event) => onDraft({ [OWN_WORDS]: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                answerInWords();
              }
            }}
          />
          <div className="flex justify-end">
            <Button type="submit" size="sm" aria-disabled={off || !words.trim() || undefined}>
              {busy && <Spinner />}
              <T>Answer</T>
            </Button>
          </div>
        </form>
      )}
      {asks.kind === "form" && (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            answer({ kind: "accept", values: formValues(asks.fields, form) });
          }}
        >
          {asks.fields.map((field) => (
            <QuestionFieldInput
              key={field.name}
              field={field}
              value={form[field.name]}
              readOnly={busy}
              onChange={(value) => onDraft({ ...form, [field.name]: value })}
            />
          ))}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-disabled={off || undefined}
              onClick={() => answer({ kind: "decline" })}
            >
              <T>Decline</T>
            </Button>
            <Button type="submit" size="sm" aria-disabled={off || undefined}>
              {busy && <Spinner />}
              <T>Accept</T>
            </Button>
          </div>
        </form>
      )}
      {asks.kind === "elsewhere" && (
        <a
          className="inline-flex items-center gap-1 justify-self-start underline"
          href={taskUrl}
          target="_blank"
          rel="noreferrer"
        >
          <T>Answer this one in Rakazo</T>
          <ArrowUpRightIcon className="size-3.5" />
        </a>
      )}
      {waitsFor && asks.kind !== "elsewhere" && (
        <p className="text-muted-foreground text-xs">
          {waitsFor === "chat" ? (
            <T>Answers can be sent once the conversation is read.</T>
          ) : (
            <T>Available when the current work ends.</T>
          )}
        </p>
      )}
      {status && status.kind !== "sending" && status.kind !== "sent" && (
        <p role="alert" className="flex items-start gap-1.5 text-destructive-foreground">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          {status.kind === "failed" ? (
            <T>Rakazo didn't answer. Your answer may not have arrived, so send it again.</T>
          ) : (
            <RefusalWords refusal={status} project={project} />
          )}
        </p>
      )}
      {!busy && question.state !== "open" && (
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-end"
          onClick={() => onDismiss(card.current)}
        >
          <T>Dismiss</T>
        </Button>
      )}
    </section>
  );
}
