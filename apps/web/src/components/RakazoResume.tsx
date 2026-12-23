import { T, useGT } from "gt-react";
import type { RakazoVisit } from "./RakazoVisit";

type SeenTask = { title: string; status: string };

/** The task the person last had open, and its row as this page last read it. */
export type LastTask = {
  place: Required<NonNullable<RakazoVisit["place"]>>;
  seen: SeenTask | null;
};

export function lastTaskAt(place: RakazoVisit["place"]): LastTask | null {
  const { spaceId, projectId, taskId } = place ?? {};
  return spaceId && projectId && taskId
    ? { place: { spaceId, projectId, taskId }, seen: null }
    : null;
}

export type ResumeState =
  | { kind: "live"; task: SeenTask; stoppedBy: string | null }
  | { kind: "lastKnown"; task: SeenTask }
  | { kind: "loading" | "unavailable" };

function useNextStep() {
  const gt = useGT();
  return (status: string) => {
    switch (status) {
      case "asking":
        return gt`Next: answer the question in Rakazo`;
      case "plan_ready":
        return gt`Next: approve the plan`;
      case "changed":
      case "verified":
        return gt`Next: review and accept the change`;
      case "check_failed":
        return gt`Next: look at the failed check`;
      case "answered":
        return gt`Next: read the answer`;
      case "planning":
      case "working":
      case "checking":
        return gt`Next: wait for the bot`;
      case "accepted":
      case "archived":
        return gt`Nothing left to do`;
      case "new":
      case "stopped":
      case "check_interrupted":
      case "failed":
      case "interrupted":
      case "drifted":
      case "branch_removed":
        return gt`Next: continue in Rakazo`;
      default:
        return gt`Next: open it to check`;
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
      className="grid w-full gap-1 rounded-xl border px-3 py-2 text-start hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {/* One line each, so news about the task never moves the rows below. */}
      <span className="truncate text-sm">
        <span className="text-muted-foreground">
          <T context="verb, go back to the last task">Resume</T>
        </span>{" "}
        <span className="font-medium">{task ? task.title : <T>Last task</T>}</span>
      </span>
      <span className="truncate text-muted-foreground text-xs">
        {resume.kind === "live" ? (
          <>
            <span className="text-foreground">{nextStep(resume.task.status)}</span>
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
