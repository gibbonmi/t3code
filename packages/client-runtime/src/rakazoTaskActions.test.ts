import { expect, it } from "vite-plus/test";
import type { Detail, PlanApproval } from "./rakazo.ts";
import { goAhead, hasGoAhead, type TaskChat, type TaskRun } from "./rakazoChat.ts";
import {
  planStanding,
  startingStatuses,
  stillOffered,
  taskActions,
  withdrawal,
} from "./rakazoTaskActions.ts";

const candidate = {
  id: "change",
  taskId: "task",
  sequence: 2,
  workspaceGeneration: 3,
  patchText: "+ fix",
  changedFiles: [{ path: "src/time.mjs" }],
  acceptedRef: null,
  acceptedCommit: null,
  acceptedAt: null,
};
const accepted = {
  ...candidate,
  acceptedRef: "refs/heads/rakazo/fix-clock",
  acceptedCommit: "abc1234",
  acceptedAt: "2026-12-20T00:00:00Z",
  acceptedRefState: "present",
};
const grant = (operation: string) => ({
  planVersion: 4,
  workspaceGeneration: 3,
  operation,
  status: "granted",
  grantedAt: "2026-01-01T00:00:00Z",
});
const task: Detail = {
  id: "task",
  projectId: "project",
  title: "Fix the clock",
  bot: { id: "bot", name: "Chief" },
  phase: "changed",
  hasAnswer: false,
  workspaceGeneration: 3,
  activeCandidateId: "change",
  activePlanVersion: 4,
  spaceId: "home",
  threadId: "thread",
  baseRef: "main",
  interruptionReason: null,
  version: 9,
  modelProvider: null,
  modelId: null,
  thinkingLevel: null,
  effectiveModel: { provider: null, modelId: null },
  reconciliation: { driftDetected: false, interrupted: false },
  grants: [grant("workspace.write"), grant("workspace.check")],
  plans: [
    {
      taskId: "task",
      version: 4,
      workspaceGeneration: 3,
      status: "approved",
      summary: "Round to minutes",
      planSteps: [],
      writeScope: [],
      namedChecks: ["unit", "lint"],
    },
  ],
  activeCandidate: candidate,
  checks: [],
};
const failedRun: TaskRun = {
  id: "run",
  status: "failed",
  trigger: "user",
  error: "The model is overloaded.",
  retryable: true,
};
const check = (candidateId: string, checkName: string, createdAt: string, status = "failed") => ({
  candidateId,
  taskId: "task",
  workspaceGeneration: 3,
  checkName,
  commandSummary: checkName,
  status,
  output: "",
  createdAt,
});

it("offers an approval until it lands, and calls a plan approved only while Rakazo does", () => {
  const goesAhead: PlanApproval = {
    taskId: "task",
    threadId: "thread",
    planVersion: 4,
    workspaceGeneration: 3,
    grants: [],
    continueNonce: "continue:approve:v4:g3:write",
    promptSeq: null,
    besideQuestion: false,
  };
  const beside = { ...goesAhead, besideQuestion: true };
  const regranted = { ...goesAhead, continueNonce: "continue:approve:v4:g3:write:1" };
  const read = {
    approval: null as PlanApproval | null,
    planApproved: false,
    runIsOpen: false,
    goAheadSent: false,
    questionsAnswered: false,
  };
  const cases: Array<[string, string, Partial<typeof read>, PlanApproval | null, string | null]> = [
    ["a draft", "plan_ready", { approval: goesAhead }, null, "offered"],
    [
      "a draft while a run is open",
      "plan_ready",
      { approval: goesAhead, runIsOpen: true },
      null,
      null,
    ],
    ["a draft beside a question", "asking", { approval: beside, runIsOpen: true }, null, "offered"],
    ["a late read", "plan_ready", { approval: goesAhead, runIsOpen: true }, goesAhead, "starting"],
    ["a late read beside a question", "asking", { approval: beside }, beside, "needs_answer"],
    [
      "a landed approval that sent no go-ahead",
      "plan_ready",
      { approval: goesAhead },
      beside,
      null,
    ],
    ["a grant withdrawn since", "plan_ready", { approval: regranted }, goesAhead, "offered"],
    ["a grant withdrawn while asking", "asking", {}, goesAhead, null],
    ["an approved plan beside a question", "asking", { planApproved: true }, null, "needs_answer"],
    [
      "an approved plan at work",
      "working",
      { planApproved: true, goAheadSent: true },
      goesAhead,
      null,
    ],
    [
      "a grant without its run yet",
      "stopped",
      { planApproved: true, goAheadSent: true },
      null,
      "starting",
    ],
    ["a task that stopped since", "stopped", { planApproved: true }, goesAhead, null],
    [
      "an approved plan whose question is answered",
      "asking",
      { planApproved: true, questionsAnswered: true },
      beside,
      "starting",
    ],
  ];
  for (const [name, phase, changes, landed, standing] of cases) {
    const now = { ...read, ...changes, detail: { ...task, phase } };
    const starting = startingStatuses(now.approval, landed, now);
    expect([name, planStanding(now, landed, starting)?.kind ?? null]).toEqual([name, standing]);
  }
});

it("offers each task action only where Rakazo does, and only for the state it was offered on", () => {
  const offered = (changes: Partial<Detail>, run: TaskRun | null = null) =>
    Object.entries(taskActions({ ...task, ...changes }, run))
      .filter(([, offer]) => offer !== null)
      .map(([name]) => name);
  const drifted = { driftDetected: true, interrupted: false };
  const cases: Array<[string, string[], Partial<Detail>, (TaskRun | null)?]> = [
    ["planning", ["stop"], { phase: "planning" }],
    ["working", ["stop"], { phase: "working", activeCandidate: accepted }],
    ["checking", [], { phase: "checking" }],
    ["asking", ["checks"], { phase: "asking", activeCandidate: accepted }],
    ["changed", ["checks"], {}],
    ["accepted", ["checks", "undo"], { phase: "accepted", activeCandidate: accepted }],
    ["failed", ["retry", "checks"], { phase: "failed" }, failedRun],
    ["failed for good", ["checks"], { phase: "failed" }, { ...failedRun, retryable: false }],
    ["drifted", ["recover"], { phase: "drifted", reconciliation: drifted }],
    [
      "drifted after an accept",
      ["recover"],
      { phase: "accepted", activeCandidate: accepted, reconciliation: drifted },
    ],
    [
      "archived",
      [],
      { phase: "archived", activeCandidate: accepted, reconciliation: drifted },
      failedRun,
    ],
    ["a newer Rakazo's phase", [], { phase: "paused", activeCandidate: accepted }, failedRun],
    ["a plan without checks", [], { plans: [{ ...task.plans[0]!, namedChecks: [] }] }],
    ["a draft plan", [], { plans: [{ ...task.plans[0]!, status: "draft" }] }],
  ];
  for (const [name, actions, changes, run] of cases)
    expect([name, offered(changes, run)]).toEqual([name, actions]);

  const interrupted = {
    ...task,
    phase: "interrupted",
    reconciliation: { driftDetected: false, interrupted: true, currentTreeDigest: "tree" },
  };
  const { recover } = taskActions(interrupted, null);
  expect(recover).toMatchObject({
    keepEdits: null,
    resume: { action: "clear_interruption", operationKey: "recover:clear_interruption:g3:v9" },
    startOver: { action: "reset_to_base", operationKey: "recover:reset_to_base:g3", version: 9 },
  });

  // Start over throws away whatever is there, so newer work in the same generation withdraws it.
  const { startOver } = recover!;
  expect(stillOffered(taskActions(interrupted, null), startOver)).toBe(true);
  expect(stillOffered(taskActions({ ...interrupted, version: 10 }, null), startOver)).toBe(false);
  const edited = { ...interrupted.reconciliation, driftDetected: true, currentTreeDigest: "newer" };
  expect(
    stillOffered(taskActions({ ...interrupted, reconciliation: edited }, null), startOver),
  ).toBe(false);

  // Without a digest, two reads that look the same can still hold different files.
  const withdrawnByNextRead = (currentTreeDigest: string | null) => {
    const read = (): Detail => ({
      ...interrupted,
      reconciliation: { driftDetected: true, interrupted: true, currentTreeDigest },
    });
    const opened = read();
    const request = taskActions(opened, null).recover!.startOver;
    const lapsed = (detail: Detail) =>
      withdrawal(taskActions(detail, null), detail, { request, read: opened });
    expect(lapsed(opened)).toBeNull();
    return lapsed(read());
  };
  expect(withdrawnByNextRead(null)).toBe("unknown");
  expect(withdrawnByNextRead("tree")).toBeNull();

  const working = { ...task, phase: "working" };
  const running = { ...failedRun, status: "running", error: null };
  expect(taskActions(working, running).stop).toMatchObject({ runId: "run" });
  expect(taskActions(working, null).stop).toMatchObject({ runId: null });
  expect(taskActions(working, failedRun).stop).toMatchObject({ runId: null });

  const first = taskActions(task, null);
  const ran = taskActions(
    {
      ...task,
      grants: [grant("workspace.write")],
      checks: [
        check("replaced", "lint", "2026-12-20T00:00:00Z"),
        check("change", "unit", "2026-12-21T00:00:00Z"),
      ],
    },
    null,
  );
  expect(first.checks).toMatchObject({
    pending: [
      { candidateId: "change", missingGrants: [], checkName: "unit" },
      { candidateId: "change", missingGrants: [], checkName: "lint" },
    ],
    again: [],
  });
  expect(ran.checks).toMatchObject({
    pending: [{ checkName: "lint" }],
    again: [
      {
        checkName: "unit",
        missingGrants: [{ operation: "workspace.check", operationKey: "approve:v4:g3:check" }],
      },
    ],
  });
  const [rerun] = ran.checks!.again;
  expect(stillOffered(ran, rerun!)).toBe(true);
  expect(stillOffered(first, rerun!)).toBe(false);
  // The result for unit leaves a lost request for lint standing, so its repeat keeps its key.
  expect(first.checks!.pending.map((request) => stillOffered(ran, request))).toEqual([false, true]);

  const repeating = [{ ...task.plans[0]!, namedChecks: ["lint", "unit", "lint"] }];
  expect(taskActions({ ...task, plans: repeating }, null).checks).toMatchObject({
    pending: [{ checkName: "lint" }, { checkName: "unit" }],
    again: [],
  });

  const undoOf = (changes: object) =>
    taskActions({ ...task, activeCandidate: { ...accepted, ...changes } }, null).undo;
  expect(undoOf({})).toMatchObject({
    branch: "rakazo/fix-clock",
    state: "present",
    acceptedAt: accepted.acceptedAt,
  });
  expect(undoOf({ acceptedRefState: "gone" })).toMatchObject({ state: "gone" });
  expect(undoOf({ acceptedAt: null })).toMatchObject({ state: "leftover", acceptedAt: null });
  const undoneFrom = (changes: object) =>
    stillOffered(
      taskActions({ ...task, activeCandidate: { ...accepted, ...changes } }, null),
      undoOf({})!,
    );
  expect(undoneFrom({})).toBe(true);
  expect(undoneFrom({ acceptedAt: "2026-12-21T00:00:00Z" })).toBe(false);
  expect(undoneFrom({ acceptedCommit: "def5678" })).toBe(false);
  expect(undoneFrom({ acceptedAt: null })).toBe(false);
});

it("takes a go-ahead as this approval's only when it follows the prompt the approval was made on", () => {
  const chat = {
    messages: [{ role: "user", seq: 7, blocks: [{ kind: "text", text: goAhead(4) }] }],
  } as unknown as TaskChat;

  expect(hasGoAhead(chat, { planVersion: 4, promptSeq: 6 })).toBe(true);
  expect(hasGoAhead(chat, { planVersion: 4, promptSeq: 7 })).toBe(false);
  expect(hasGoAhead(chat, { planVersion: 4, promptSeq: null })).toBe(false);
});
