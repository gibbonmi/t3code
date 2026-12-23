import {
  decisionOrder,
  type ListedTask,
  needsDecision,
  type ProjectTasks,
} from "@t3tools/client-runtime/rakazo";
import { T, useGT, useLocale } from "gt-react";
import { CheckIcon, CircleAlertIcon, ListFilterIcon } from "lucide-react";
import { useState } from "react";
import { matchesSearch, RakazoTaskRows } from "./RakazoTaskRows";
import type { RakazoVisit } from "./RakazoVisit";
import { Button } from "./ui/button";
import { Toggle } from "./ui/toggle";

function listedTasks(projects: ReadonlyArray<ProjectTasks>) {
  return projects.flatMap((project) => (project.state === "listed" ? project.tasks : []));
}

export function useNeedsMe(
  visit: RakazoVisit | null,
  projects: ReadonlyArray<ProjectTasks> | null,
  openTaskId: string | undefined,
) {
  const [filteredVisit, setFilteredVisit] = useState<RakazoVisit | null>(null);
  const [shownIds, setShownIds] = useState<ReadonlyArray<string>>([]);
  const on = visit !== null && filteredVisit === visit;
  const taskIds = on && projects ? decisionOrder(shownIds, projects, openTaskId) : shownIds;
  if (taskIds.join() !== shownIds.join()) setShownIds(taskIds);
  return {
    on,
    taskIds,
    setOn: (next: boolean) => {
      setFilteredVisit(next ? visit : null);
      setShownIds([]);
    },
  };
}

export function NeedsMeToggle({
  projects,
  on,
  setOn,
}: {
  projects: ReadonlyArray<ProjectTasks>;
  on: boolean;
  setOn: (on: boolean) => void;
}) {
  const gt = useGT();
  const names = new Intl.ListFormat(useLocale(), { type: "conjunction" });
  const count = listedTasks(projects).filter(needsDecision).length;
  const complete = projects.every((project) => project.state === "listed");
  const unreadable = projects.filter((project) => project.state === "unreadable");
  return (
    <>
      <Toggle variant="outline" size="sm" pressed={on} onPressedChange={setOn}>
        {on ? <CheckIcon /> : <ListFilterIcon />}
        <T>Needs me</T>{" "}
        {(complete || count > 0) && (
          <span className="tabular-nums">{complete ? count : `${count}+`}</span>
        )}
      </Toggle>
      {unreadable.length > 0 && (
        <p className="flex items-start gap-1.5 wrap-anywhere text-sm text-warning-foreground">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          {gt`Couldn't read what needs you in ${{ projects: names.format(unreadable.map(({ name }) => name)) }}.`}
        </p>
      )}
    </>
  );
}

export function NeedsMeList({
  projects,
  taskIds,
  term,
  openTaskId,
  labels,
  onClearSearch,
  onOpen,
}: {
  projects: ReadonlyArray<ProjectTasks>;
  taskIds: ReadonlyArray<string>;
  term: string;
  openTaskId: string | undefined;
  labels: Record<string, string>;
  onClearSearch: () => void;
  onOpen: (row: ListedTask) => void;
}) {
  const gt = useGT();
  const listed = listedTasks(projects);
  const rows = taskIds.flatMap((id) => listed.filter((row) => row.id === id));
  const matches = rows.filter((row) => matchesSearch(row, term));
  const hidden = rows.filter((row) => needsDecision(row) && !matches.includes(row)).length;
  return (
    <>
      {hidden > 0 && (
        <Button onClick={onClearSearch} variant="outline" size="sm">
          <T>Show hidden decisions</T> ({hidden})
        </Button>
      )}
      {matches.length > 0 ? (
        <section aria-label={gt`Needs me`}>
          <RakazoTaskRows
            rows={matches}
            stacked
            openTaskId={openTaskId}
            labels={labels}
            projectNames={new Map(projects.map(({ id, name }) => [id, name]))}
            onOpen={onOpen}
          />
        </section>
      ) : (
        <p className="text-muted-foreground">
          {rows.length > 0 ? (
            <T>No matching tasks</T>
          ) : projects.some((project) => project.state === "loading") ? (
            <T>Loading…</T>
          ) : (
            projects.every((project) => project.state === "listed") &&
            gt`Nothing in this workspace needs you.`
          )}
        </p>
      )}
    </>
  );
}
