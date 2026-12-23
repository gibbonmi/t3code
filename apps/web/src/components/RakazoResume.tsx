import {
  nextAction,
  type ProjectTasks,
  type RakazoSelection,
  type RakazoState,
} from "@t3tools/client-runtime/rakazo";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";
import { keepLastTask, type LastTask, type RakazoVisit } from "./RakazoVisit";

type SeenTask = NonNullable<LastTask["seen"]>;
type ReadyData = Extract<RakazoState, { kind: "ready" }>["data"];

export type ResumeState =
  | { kind: "live"; task: SeenTask; stoppedBy: string | null }
  | { kind: "lastKnown"; task: SeenTask }
  | { kind: "loading" | "unavailable" };

function seenNow(
  { place, seen }: LastTask,
  spaceId: string | undefined,
  projects: ReadonlyArray<ProjectTasks> | null,
) {
  if (!projects || spaceId !== place.spaceId) return seen;
  const project = projects.find(({ id }) => id === place.projectId);
  if (project && project.state !== "listed") return seen;
  const row = project?.tasks.find(({ id }) => id === place.taskId);
  if (!row) return null;
  const { title, status, activeCandidateId } = row;
  return seen?.title === title &&
    seen.status === status &&
    seen.activeCandidateId === activeCandidateId
    ? seen
    : { title, status, activeCandidateId };
}

export function useLastTask(
  visit: RakazoVisit | null,
  spaceId: string | undefined,
  projects: ReadonlyArray<ProjectTasks> | null,
) {
  const [held, setHeld] = useState<{ visit: RakazoVisit | null; lastTask: LastTask | null }>({
    visit: null,
    lastTask: null,
  });
  const kept = held.visit === visit ? held.lastTask : (visit?.lastTask ?? null);
  const seen = kept && seenNow(kept, spaceId, projects);
  const lastTask = kept && seen !== kept.seen ? { ...kept, seen } : kept;
  if (held.visit !== visit || lastTask !== kept) setHeld({ visit, lastTask });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the kept visit outlives this page, so the next page starts from what this one last saw
  useEffect(() => keepLastTask(held.visit, held.lastTask), [held]);
  return {
    lastTask,
    openLastTask: ({ spaceId, projectId, taskId }: RakazoSelection) => {
      if (spaceId && projectId && taskId && taskId !== lastTask?.place.taskId)
        setHeld({ visit, lastTask: { place: { spaceId, projectId, taskId }, seen: null } });
    },
    forgetLastTask: () => setHeld({ visit, lastTask: null }),
  };
}

export function resumeState(
  { place, seen }: LastTask,
  {
    data,
    projects,
    openTaskId,
  }: {
    data: ReadyData | null;
    projects: ReadonlyArray<ProjectTasks> | null;
    openTaskId: string | undefined;
  },
): ResumeState {
  const open = place.taskId === openTaskId;
  const read = data?.requestedId === place.taskId;
  const project = projects?.find(({ id }) => id === place.projectId);
  const listed = project?.state === "listed" && project.tasks.some(({ id }) => id === place.taskId);
  if (seen && listed && !(open && read && !data.task)) {
    const evidence = open && read && !data.outdated ? data.evidence : null;
    const stoppedBy =
      evidence && "interruptionReason" in evidence ? evidence.interruptionReason : null;
    return { kind: "live", task: seen, stoppedBy };
  }
  if (seen) return { kind: "lastKnown", task: seen };
  const loading = project?.state === "loading" || (data !== null && open && !read);
  return { kind: loading ? "loading" : "unavailable" };
}

function useNextStep() {
  const gt = useGT();
  return (task: SeenTask) => {
    const action = nextAction(task);
    switch (action) {
      case "answer":
        return gt`Next: answer the question in Rakazo`;
      case "approve":
        return gt`Next: approve the plan`;
      case "accept":
        return gt`Next: review and accept the change`;
      case "inspect":
        return gt`Next: open it to check`;
      case "read":
        return gt`Next: read the answer`;
      case "wait":
        return gt`Next: wait for the bot`;
      case "none":
        return gt`Nothing left to do`;
      case "continue":
        return gt`Next: continue in Rakazo`;
      default: {
        const _exhaustive: never = action;
        return _exhaustive;
      }
    }
  };
}

export function RakazoResume({
  resume,
  labels,
  onOpen,
}: {
  resume: ResumeState;
  labels: Record<string, string>;
  onOpen: () => void;
}) {
  const gt = useGT();
  const nextStep = useNextStep();
  const task = "task" in resume ? resume.task : null;
  const label = task && (labels[task.status] ?? gt`Unknown`);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="grid w-full max-w-xl gap-1 rounded-xl border px-3 py-2 text-start hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="truncate text-sm">
        <span className="text-muted-foreground">
          <T context="verb, go back to the last task">Resume</T>
        </span>{" "}
        <span className="font-medium">{task ? task.title : <T>Last task</T>}</span>
      </span>
      <span className="truncate text-muted-foreground text-xs">
        {resume.kind === "live" ? (
          <>
            <span className="text-foreground">{nextStep(resume.task)}</span>
            {" · "}
            {resume.stoppedBy ?? label}
          </>
        ) : resume.kind === "lastKnown" ? (
          gt`Last known: ${{ status: label }}`
        ) : resume.kind === "loading" ? (
          <T>Loading…</T>
        ) : (
          <T>Unavailable</T>
        )}
      </span>
    </button>
  );
}
