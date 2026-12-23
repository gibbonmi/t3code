import { expect, it } from "vite-plus/test";
import type { Detail, TaskRun } from "./rakazo.ts";
import { stillOffered, taskActions } from "./rakazoTaskActions.ts";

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

it("offers each task action only where Rakazo does, under a key that moves with what it acts on", () => {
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

  const { recover } = taskActions(
    { ...task, phase: "interrupted", reconciliation: { driftDetected: false, interrupted: true } },
    null,
  );
  expect(recover).toMatchObject({
    keepEdits: null,
    resume: { action: "clear_interruption", operationKey: "recover:clear_interruption:g3:v9" },
    startOver: { action: "reset_to_base", operationKey: "recover:reset_to_base:g3" },
  });

  // Rakazo answers a used key with the old result, so only a finished run may change it.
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
    pending: {
      candidateId: "change",
      missingGrants: [],
      runs: [
        { checkName: "unit", operationKey: "check:change:unit:first" },
        { checkName: "lint", operationKey: "check:change:lint:first" },
      ],
    },
    again: [],
  });
  expect(ran.checks).toMatchObject({
    pending: { runs: [{ operationKey: "check:change:lint:first" }] },
    again: [
      {
        checkName: "unit",
        request: {
          missingGrants: [{ operation: "workspace.check", operationKey: "approve:v4:g3:check" }],
          runs: [{ operationKey: "check:change:unit:2026-12-21T00:00:00Z" }],
        },
      },
    ],
  });
  const rerun = ran.checks!.again[0]!.request;
  expect(stillOffered(ran, rerun)).toBe(true);
  expect(stillOffered(first, rerun)).toBe(false);

  const undoOf = (changes: object) =>
    taskActions({ ...task, activeCandidate: { ...accepted, ...changes } }, null).undo;
  expect(undoOf({})).toMatchObject({ branch: "rakazo/fix-clock", state: "present" });
  expect(undoOf({ acceptedRefState: "gone" })).toMatchObject({ state: "gone" });
  expect(undoOf({ acceptedAt: null })).toMatchObject({ state: "leftover" });
});
