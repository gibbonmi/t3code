import type { ListedTask } from "@t3tools/client-runtime/rakazo";
import { useGT } from "gt-react";

export function matchesSearch(row: ListedTask, term: string) {
  return row.title.toLowerCase().includes(term) || row.bot.name.toLowerCase().includes(term);
}

export function RakazoTaskRows({
  rows,
  stacked,
  openTaskId,
  labels,
  projectNames,
  onOpen,
}: {
  rows: ReadonlyArray<ListedTask>;
  stacked: boolean;
  openTaskId: string | undefined;
  labels: Record<string, string>;
  projectNames?: ReadonlyMap<string, string>;
  onOpen: (row: ListedTask) => void;
}) {
  const gt = useGT();
  return (
    <div className="@container divide-y overflow-hidden rounded-xl border">
      {rows.map((row) => (
        <button
          key={row.id}
          type="button"
          aria-pressed={openTaskId === row.id}
          onClick={() => onOpen(row)}
          className={
            stacked
              ? "grid w-full gap-1 px-3 py-2 text-start hover:bg-accent/50 aria-pressed:bg-accent border-s-2 border-s-transparent aria-pressed:border-s-primary"
              : "grid w-full items-center gap-1 px-3 py-2 text-start hover:bg-accent/50 aria-pressed:bg-accent border-s-2 border-s-transparent aria-pressed:border-s-primary @xs:grid-cols-[minmax(0,1fr)_9rem]"
          }
        >
          <span className="wrap-anywhere font-medium text-sm">{row.title}</span>
          <span className="flex min-w-0 justify-between gap-2 text-muted-foreground text-xs">
            <span
              className={
                row.status === "check_failed" || row.status === "failed"
                  ? "text-destructive-foreground"
                  : undefined
              }
            >
              {labels[row.status] ?? gt`Unknown`}
            </span>
            <span className="wrap-anywhere text-end">
              {projectNames && `${projectNames.get(row.projectId)} · `}
              {row.bot.name}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
