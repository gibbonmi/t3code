import { expect, it } from "vite-plus/test";
import type { TaskChat } from "./rakazoChat.ts";
import {
  hasCard,
  noReply,
  sendStatus,
  settleAnswer,
  settleSend,
  startAnswer,
  startSend,
} from "./rakazoReply.ts";

const chat: TaskChat = {
  threadId: "thread",
  messages: [{ id: "prompt", seq: 1, role: "user", createdAt: "2026-01-01T00:00:00Z", blocks: [] }],
  olderCursor: null,
  run: null,
  approvals: [],
};
const sent = { kind: "sent" } as const;
const failed = { kind: "failed" } as const;
const rejected = { kind: "rejected", message: "This task is archived" } as const;

it("lets a late result settle only the message whose key it carries", () => {
  const first = startSend({ ...noReply, text: "Keep the seconds." }, "key-a", chat);
  const back = startSend({ ...first, text: "Drop the seconds." }, "key-b", chat);
  expect(back.send?.clientNonce).toBe("key-a");

  const second = startSend(settleSend(back, "key-a", sent), "key-b", chat);
  expect(second.send).toMatchObject({ text: "Drop the seconds.", clientNonce: "key-b" });
  const lost = settleSend(settleSend(second, "key-b", failed), "key-a", sent);
  expect(lost.text).toBe("Drop the seconds.");
  expect(startSend(lost, "key-c", chat).send?.clientNonce).toBe("key-b");
});

it("shows a message in flight, delivered or refused as it is, whoever reads it", () => {
  const typed = { ...noReply, text: "Keep the seconds.\n" };
  const sending = startSend(typed, "key-a", chat);
  expect(sendStatus(sending)).toEqual({ kind: "sending" });
  expect(settleSend(sending, "key-a", sent)).toMatchObject({ text: "", send: null });
  expect(settleSend({ ...sending, text: "And the date." }, "key-a", sent).text).toBe(
    "And the date.",
  );

  const refused = settleSend(sending, "key-a", rejected);
  expect(refused.text).toBe(typed.text);
  expect(sendStatus(refused)).toEqual(rejected);
  expect(sendStatus({ ...refused, text: "Something else" })).toBeNull();
});

it("keeps each question's answer apart from the others", () => {
  const first = settleAnswer(startAnswer(noReply, "first"), "first", sent);
  const both = startAnswer(first, "second");
  expect(hasCard("open", both.answers.first)).toBe(false);
  expect(both.answers.second).toEqual({ kind: "sending" });

  const together = startAnswer(startAnswer(noReply, "first"), "second");
  expect(together.answers).toEqual({ first: { kind: "sending" }, second: { kind: "sending" } });
  const settled = settleAnswer(settleAnswer(together, "second", rejected), "first", sent);
  expect(settled.answers).toEqual({ first: sent, second: rejected });
});
