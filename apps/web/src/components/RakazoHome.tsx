import {
  desktopSession,
  rakazoClient,
  taskGroup,
  watchProject,
  type RakazoSelection,
  type RakazoState,
} from "@t3tools/client-runtime/rakazo";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronsUpDownIcon, GitBranchIcon, LayersIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { rakazoDesktopUrl } from "../env";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { Button } from "./ui/button";
import { toastManager } from "./ui/toast";
import { Input } from "./ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "./ui/menu";
import { SidebarInset } from "./ui/sidebar";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";

function useLabels(): Record<string, string> {
  const gt = useGT();
  return {
    attention: gt`Needs you`,
    active: gt`In progress`,
    closed: gt`Closed`,
    planning: gt`Planning`,
    working: gt`Working`,
    idle: gt`Idle`,
    checking: gt`Checking`,
    plan_ready: gt`Plan ready`,
    new: gt`New`,
    asking: gt`Waiting for input`,
    stopped: gt`Stopped`,
    changed: gt`Changes ready`,
    check_failed: gt`Check failed`,
    check_interrupted: gt`Check interrupted`,
    verified: gt`Checks passed`,
    accepted: gt`Accepted`,
    failed: gt`Failed`,
    interrupted: gt`Interrupted`,
    drifted: gt`Workspace changed`,
    archived: gt`Archived`,
    queued: gt`Queued`,
    running: gt`Running`,
    passed: gt`Passed`,
  };
}

type DesktopSession = NonNullable<ReturnType<typeof desktopSession>>;

// Retain the native session across route changes, never across renderer reloads.
let signedInSession: DesktopSession | undefined;

function DesktopSignIn({
  url,
  onSignedIn,
}: {
  url: string;
  onSignedIn: (session: DesktopSession) => void;
}) {
  const [status, setStatus] = useState<"idle" | "busy" | "denied" | "offline">("idle");
  async function signIn(form: HTMLFormElement) {
    const data = new FormData(form);
    setStatus("busy");
    try {
      const result = await fetch(url + "/api/auth/sign-in/email", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: data.get("email"), password: data.get("password") }),
      });
      if (!result.ok) {
        setStatus(result.status >= 500 ? "offline" : "denied");
        return;
      }
      const session = desktopSession(await result.json());
      if (!session) {
        setStatus("denied");
        return;
      }
      if (form.isConnected) onSignedIn(session);
    } catch {
      setStatus("offline");
    }
  }
  return (
    <form
      className="grid w-full max-w-sm gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (status !== "busy") void signIn(event.currentTarget);
      }}
    >
      <label className="grid gap-1 text-sm">
        <T>Email</T>
        <Input type="email" name="email" autoComplete="username" required />
      </label>
      <label className="grid gap-1 text-sm">
        <T>Password</T>
        <Input type="password" name="password" autoComplete="current-password" required />
      </label>
      {status === "denied" && (
        <p role="alert">
          <T>Rakazo sign-in failed.</T>
        </p>
      )}
      {status === "offline" && (
        <p role="alert">
          <T>Rakazo disconnected. Check your connection and refresh.</T>
        </p>
      )}
      <Button type="submit" disabled={status === "busy"}>
        <T>Sign in to Rakazo</T>
      </Button>
    </form>
  );
}

function makeClient(origin: string, token?: string) {
  if (rakazoDesktopUrl && !token) return null;
  try {
    return rakazoClient(
      origin,
      window.fetch.bind(window),
      import.meta.env.VITE_RAKAZO_API_ORIGIN?.trim(),
      rakazoDesktopUrl && token ? { url: rakazoDesktopUrl, token } : undefined,
    );
  } catch {
    return null;
  }
}

export default function RakazoHome({ origin }: { origin: string }) {
  const gt = useGT();
  const labels = useLabels();
  const [state, setState] = useState<RakazoState>({ kind: "loading" });
  const [selection, select] = useState<RakazoSelection>({});
  const [query, setQuery] = useState("");
  const [session, setSession] = useState(signedInSession);
  const [client, setClient] = useState(() => makeClient(origin, signedInSession?.token));
  const signedIn = Boolean(rakazoDesktopUrl && client);
  function connect(next?: DesktopSession) {
    signedInSession = next;
    setSession(next);
    // The oRPC proxy is callable, so passing it directly would invoke it as a state updater.
    setClient(() => makeClient(origin, next?.token));
    setState({ kind: "loading" });
    setQuery("");
    select({});
  }
  function openWorkspace(spaceId: string) {
    setState({ kind: "loading" });
    setQuery("");
    select({ spaceId });
  }
  function signOut() {
    if (!rakazoDesktopUrl || !session) return;
    const { token } = session;
    connect();
    const failed = () => {
      toastManager.add({
        type: "warning",
        title: gt`Couldn't sign out of ${{ server: "Rakazo" }}`,
      });
    };
    void fetch(rakazoDesktopUrl + "/api/auth/sign-out", {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: "{}",
    }).then((response) => {
      if (!response.ok) failed();
    }, failed);
  }
  const retry = () => select((previous) => ({ ...previous }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to the selected Rakazo workspace and dispose the stream on navigation
  useEffect(() => {
    if (!client) return;
    const stop = watchProject(client, selection, (next) => {
      if (next.kind === "denied" && selection.spaceId !== undefined) {
        // Membership of a chosen workspace can end while the session lives on.
        setState({ kind: "loading" });
        select({});
        return;
      }
      if (next.kind === "denied" && rakazoDesktopUrl) {
        signedInSession = undefined;
        setSession(undefined);
        setClient(null);
      }
      setState(next);
    });
    const reconnect = () => select((previous) => ({ ...previous }));
    const disconnect = () => {
      stop();
      setState({ kind: "offline" });
    };
    window.addEventListener("focus", reconnect);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", disconnect);
    return () => {
      window.removeEventListener("focus", reconnect);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", disconnect);
      stop();
    };
  }, [client, selection]);

  const data = state.kind === "ready" ? state.data : null;
  const project = data?.project;
  const task = data?.task;
  const evidence = data?.evidence;
  const tasks = data?.tasks ?? [];
  const term = query.trim().toLowerCase();
  const roster = data?.bots.filter((bot) => bot.name.toLowerCase().includes(term)) ?? [];
  const matches = tasks.filter(
    (row) => row.title.toLowerCase().includes(term) || row.bot.name.toLowerCase().includes(term),
  );
  const hidden = tasks.filter(
    (row) => taskGroup(row) === "attention" && !matches.includes(row),
  ).length;
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Rakazo projects`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden"
    >
      <WorkspacePageHeader>
        <LayersIcon className="size-4 text-primary" />
        <h1 className="font-medium text-sm">
          <T>Rakazo projects</T>
        </h1>
        {data && (
          <Menu>
            <MenuTrigger render={<Button variant="ghost" size="sm" className="min-w-0" />}>
              <span className="text-muted-foreground">
                <T>Workspace</T>
              </span>
              <span className="truncate">{data.workspace.name}</span>
              <ChevronsUpDownIcon className="text-muted-foreground" />
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuGroup>
                {session && (
                  <MenuGroupLabel>
                    <span className="block truncate">{session.email}</span>
                  </MenuGroupLabel>
                )}
                <MenuRadioGroup value={data.workspace.id} onValueChange={openWorkspace}>
                  {data.workspaces.map((workspace) => (
                    <MenuRadioItem key={workspace.id} value={workspace.id}>
                      <span className="truncate">{workspace.name}</span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuGroup>
            </MenuPopup>
          </Menu>
        )}
        <div className="ms-auto flex gap-2">
          {signedIn && (
            <Button variant="ghost" size="sm" onClick={signOut}>
              <T>Sign out of Rakazo</T>
            </Button>
          )}
          {(!rakazoDesktopUrl || signedIn) && (
            <Button variant="outline" size="sm" onClick={retry}>
              <T>Refresh</T>
            </Button>
          )}
        </div>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-auto scrollbar-gutter-both border-t p-4 md:p-6">
        {rakazoDesktopUrl && !signedIn ? (
          <div className="grid justify-items-center py-12">
            <DesktopSignIn url={rakazoDesktopUrl} onSignedIn={connect} />
          </div>
        ) : !data ? (
          <div className="m-auto grid max-w-lg justify-items-start gap-4 py-12" role="status">
            {client && state.kind === "loading" ? (
              <T>Loading…</T>
            ) : state.kind === "denied" ? (
              <Button
                render={<a href={origin + "/sign-in"} target="_blank" rel="noopener noreferrer" />}
              >
                <T>Sign in to Rakazo</T>
                <ArrowUpRightIcon />
              </Button>
            ) : (
              <T>Rakazo disconnected. Check your connection and refresh.</T>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              {data.projects.length > 0 && (
                <div className="w-full sm:w-60">
                  <Select
                    items={data.projects.map((p) => ({ value: p.id, label: p.name }))}
                    value={project?.id ?? null}
                    onValueChange={(projectId) => {
                      if (projectId) {
                        setQuery("");
                        setState({ kind: "loading" });
                        select({ spaceId: data.workspace.id, projectId });
                      }
                    }}
                  >
                    <SelectTrigger aria-label={gt`Project`}>
                      <SelectValue placeholder={gt`Project`} />
                    </SelectTrigger>
                    <SelectPopup>
                      {data.projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              )}
              {project && (
                <>
                  <span className="flex items-center gap-1 font-mono text-muted-foreground text-xs">
                    <GitBranchIcon className="size-3" />
                    {project.defaultBaseRef}
                  </span>
                  <span className="text-muted-foreground text-sm">
                    <T>Tasks</T> {tasks.length}
                  </span>
                  <a
                    className="inline-flex items-center gap-1 text-sm underline"
                    href={origin + "/app/projects/" + encodeURIComponent(project.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <T>Open project</T>
                    <ArrowUpRightIcon className="size-3.5" />
                  </a>
                </>
              )}
              <div className="w-full sm:ms-auto sm:w-56">
                <Input
                  type="search"
                  aria-label={gt`Find task or bot`}
                  placeholder={gt`Find task or bot`}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </div>
            {roster.length > 0 && (
              <section className="my-5 space-y-2">
                <h2 className="flex items-center gap-2 font-medium text-sm">
                  <T>Workspace bots</T>
                  <span className="text-muted-foreground">{roster.length}</span>
                </h2>
                <div className="flex flex-wrap gap-2">
                  {roster.map((bot) => (
                    <a
                      key={bot.id}
                      href={origin + "/app/" + encodeURIComponent(bot.id)}
                      target="_blank"
                      rel="noreferrer"
                      aria-description={gt`Open chat`}
                      className="group flex min-w-0 max-w-full items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-accent focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span
                        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 font-medium text-primary"
                        aria-hidden="true"
                      >
                        {Array.from(bot.name)[0]}
                      </span>
                      <span className="grid min-w-0 gap-0.5">
                        <span className="truncate font-medium">{bot.name}</span>
                        <span
                          className={
                            bot.state === "failed"
                              ? "text-destructive-foreground text-xs"
                              : bot.state === "idle"
                                ? "text-muted-foreground text-xs"
                                : "text-primary text-xs"
                          }
                        >
                          {labels[bot.state] ?? gt`Unknown`}
                        </span>
                      </span>
                      <ArrowUpRightIcon className="size-3.5 text-muted-foreground group-hover:text-foreground" />
                    </a>
                  ))}
                </div>
              </section>
            )}
            {term && !roster.length && !tasks.length ? (
              <p className="py-6 text-muted-foreground text-sm">
                <T>No matching bots</T>
              </p>
            ) : !project ? (
              <p className="border-t py-4 text-muted-foreground text-sm">
                {data.projectAccessDenied ? (
                  <T>This account has no project access in this workspace.</T>
                ) : (
                  <T>No project available</T>
                )}
              </p>
            ) : !tasks.length ? (
              <div className="mt-4 rounded-xl border border-dashed p-6 text-center text-muted-foreground text-sm">
                <T>No project tasks yet</T>
              </div>
            ) : (
              <div className="mt-4 grid gap-5 md:grid-cols-[minmax(14rem,2fr)_minmax(0,3fr)]">
                <div className="max-h-64 min-w-0 space-y-4 overflow-y-auto md:max-h-none md:overflow-visible">
                  {hidden > 0 && (
                    <Button onClick={() => setQuery("")} variant="outline" size="sm">
                      <T>Show hidden decisions</T> ({hidden})
                    </Button>
                  )}
                  {!matches.length && (
                    <p className="text-muted-foreground">
                      <T>No matching tasks</T>
                    </p>
                  )}
                  {(["attention", "active", "closed"] as const).map((group) => {
                    const rows = matches.filter((row) => taskGroup(row) === group);
                    if (!rows.length) return null;
                    return (
                      <section key={group}>
                        <h2 className="mb-2 flex gap-2 font-medium text-sm">
                          {labels[group]}{" "}
                          <span className="text-muted-foreground">{rows.length}</span>
                        </h2>
                        <div className="@container divide-y overflow-hidden rounded-xl border">
                          {rows.map((row) => (
                            <button
                              key={row.id}
                              type="button"
                              aria-pressed={selection.taskId === row.id}
                              onClick={() =>
                                select({
                                  spaceId: data.workspace.id,
                                  projectId: project.id,
                                  taskId: row.id,
                                })
                              }
                              className={
                                group === "attention"
                                  ? "grid w-full gap-1 px-3 py-2 text-start hover:bg-accent/50 aria-pressed:bg-accent border-s-2 border-s-transparent aria-pressed:border-s-primary"
                                  : "grid w-full items-center gap-1 px-3 py-2 text-start hover:bg-accent/50 aria-pressed:bg-accent border-s-2 border-s-transparent aria-pressed:border-s-primary @xs:grid-cols-[minmax(0,1fr)_9rem]"
                              }
                            >
                              <span className="wrap-anywhere font-medium text-sm">{row.title}</span>
                              <span className="flex min-w-0 justify-between gap-2 text-muted-foreground text-xs">
                                <span
                                  className={
                                    row.phase === "check_failed" || row.phase === "failed"
                                      ? "text-destructive-foreground"
                                      : undefined
                                  }
                                >
                                  {labels[row.phase] ?? gt`Unknown`}
                                </span>
                                <span className="wrap-anywhere text-end">{row.bot.name}</span>
                              </span>
                            </button>
                          ))}
                        </div>
                      </section>
                    );
                  })}
                </div>
                <section
                  aria-live="polite"
                  className="min-w-0 space-y-4 self-start rounded-xl border bg-card p-4 md:sticky md:top-0"
                >
                  {selection.taskId && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          select({ spaceId: data.workspace.id, projectId: project.id })
                        }
                      >
                        <T>Overview</T>
                      </Button>
                      {selection.taskId === task?.id && (
                        <a
                          className="inline-flex items-center gap-1 text-sm underline"
                          target="_blank"
                          rel="noreferrer"
                          href={
                            origin +
                            "/app/projects/" +
                            encodeURIComponent(project.id) +
                            "/tasks/" +
                            encodeURIComponent(task.id)
                          }
                        >
                          <T>Open in Rakazo</T>
                          <ArrowUpRightIcon className="size-3.5" />
                        </a>
                      )}
                    </div>
                  )}
                  {!selection.taskId ? (
                    <div className="grid gap-3">
                      <h2 className="font-medium text-sm">
                        <T>Task status</T>
                      </h2>
                      {Array.from(new Set(tasks.map((row) => row.phase))).map((phase) => {
                        const count = tasks.filter((row) => row.phase === phase).length;
                        return (
                          <div
                            key={phase}
                            className="grid grid-cols-[8rem_1fr_2rem] items-center gap-2 text-xs"
                          >
                            <span>{labels[phase] ?? gt`Unknown`}</span>
                            <div className="h-2 overflow-hidden rounded-full bg-muted">
                              <div
                                className={
                                  phase === "check_failed" || phase === "failed"
                                    ? "h-full rounded-full bg-destructive"
                                    : "h-full rounded-full bg-primary"
                                }
                                style={{ width: (count / tasks.length) * 100 + "%" }}
                              />
                            </div>
                            <span className="text-end tabular-nums">{count}</span>
                          </div>
                        );
                      })}
                      <p className="text-muted-foreground text-sm">
                        <T>Select a task to inspect its changes and checks.</T>
                      </p>
                    </div>
                  ) : selection.taskId !== task?.id ? (
                    <p>
                      {selection.taskId === data.requestedId ? (
                        <T>Task unavailable</T>
                      ) : (
                        <T>Loading…</T>
                      )}
                    </p>
                  ) : (
                    task && (
                      <>
                        <h2 className="wrap-anywhere font-medium text-lg">{task.title}</h2>
                        {evidence?.kind === "changed" ? (
                          <T>Task changed. Refresh to review.</T>
                        ) : evidence?.kind === "plan" ? (
                          <div className="space-y-4 wrap-anywhere text-sm">
                            <p>{evidence.plan.summary}</p>
                            <ol className="list-decimal space-y-2 pl-5 marker:text-muted-foreground">
                              {evidence.plan.planSteps.map((step) => (
                                <li key={step.id}>
                                  {step.title}
                                  {step.detail && step.detail !== step.title && (
                                    <p className="text-muted-foreground">{step.detail}</p>
                                  )}
                                </li>
                              ))}
                            </ol>
                            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t pt-3">
                              {evidence.plan.writeScope.length > 0 && (
                                <>
                                  <dt className="text-muted-foreground">
                                    <T>Files</T>
                                  </dt>
                                  <dd>
                                    {evidence.plan.writeScope.map((path) => (
                                      <code key={path} className="block">
                                        {path}
                                      </code>
                                    ))}
                                  </dd>
                                </>
                              )}
                              {evidence.plan.namedChecks.length > 0 && (
                                <>
                                  <dt className="text-muted-foreground">
                                    <T>Checks</T>
                                  </dt>
                                  <dd>
                                    {evidence.plan.namedChecks.map((name) => (
                                      <code key={name} className="block">
                                        {name}
                                      </code>
                                    ))}
                                  </dd>
                                </>
                              )}
                            </dl>
                          </div>
                        ) : evidence?.kind === "empty" ? (
                          <T>No patch yet</T>
                        ) : (
                          evidence?.kind === "current" && (
                            <>
                              <div className="flex items-center gap-2 font-medium text-sm">
                                <T>Revision</T> {evidence.sequence}
                              </div>
                              {!evidence.checks.length && (
                                <p className="text-muted-foreground text-sm">
                                  <T>No checks yet</T>
                                </p>
                              )}
                              {evidence.checks.map((check) => (
                                <div className="space-y-2" key={check.checkName}>
                                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                                    <code className="wrap-anywhere">{check.commandSummary}</code>
                                    <strong
                                      className={
                                        check.status === "failed"
                                          ? "text-destructive-foreground"
                                          : check.status === "passed"
                                            ? "text-success-foreground"
                                            : "text-foreground"
                                      }
                                    >
                                      {labels[check.status] ?? gt`Unknown`}
                                    </strong>
                                  </div>
                                  {check.output && (
                                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs">
                                      {check.output}
                                    </pre>
                                  )}
                                </div>
                              ))}
                              {evidence.checks.length === 1 &&
                                evidence.checks[0]?.commandSummary ===
                                  "builtin patch-whitespace" && (
                                  <p className="text-sm text-warning-foreground">
                                    <T>Only whitespace was checked.</T>
                                  </p>
                                )}
                              <pre className="max-h-80 overflow-auto rounded-lg bg-muted p-3 text-xs leading-5">
                                {Array.from(
                                  evidence.patch.matchAll(/[^\n]*\n|[^\n]+$/g),
                                  ({ 0: line, index: offset }) => (
                                    <span
                                      key={offset}
                                      className={
                                        line.startsWith("+++") || line.startsWith("---")
                                          ? "text-muted-foreground"
                                          : line.startsWith("+")
                                            ? "text-diff-addition-foreground"
                                            : line.startsWith("-")
                                              ? "text-diff-deletion-foreground"
                                              : undefined
                                      }
                                    >
                                      {line}
                                    </span>
                                  ),
                                )}
                              </pre>
                            </>
                          )
                        )}
                      </>
                    )
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </div>
    </SidebarInset>
  );
}
