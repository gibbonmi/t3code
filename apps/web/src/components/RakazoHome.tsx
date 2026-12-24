import {
  acceptChange,
  approvePlan,
  desktopSession,
  importRepository,
  missingGrants,
  outdateNewTaskModels,
  outdatePage,
  rakazoClient,
  readAccount,
  savesPick,
  setTaskModel,
  showList,
  t3CodeModels,
  taskGroup,
  watchProject,
  withdrawTask,
  workspaceSignals,
  type AvailableRepository,
  type BrokenComputer,
  type BrokenComputers,
  type PlanApproval,
  type RakazoSelection,
  type RakazoState,
  type ReadRequest,
  type TaskModelPick,
} from "@t3tools/client-runtime/rakazo";
import type { TaskChat } from "@t3tools/client-runtime/rakazo-chat";
import { type BotOffer, nextTurnShown } from "@t3tools/client-runtime/rakazo-models";
import { rakazoRetries } from "@t3tools/client-runtime/rakazo-retries";
import {
  planStanding,
  showsGoAhead,
  startingStatuses,
  taskActions,
  type TaskOffer,
} from "@t3tools/client-runtime/rakazo-task-actions";
import { T, useGT, useLocale, useMessages } from "gt-react";
import {
  ArchiveRestoreIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  CircleAlertIcon,
  CircleDotIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  LayersIcon,
  LogOutIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { type DesktopSession, type HeldSession, rakazoSessions } from "../connection/rakazoSession";
import { isElectron, rakazoDesktopUrl } from "../env";
import { useDelayedStatus } from "../hooks/useDelayedStatus";
import { useClientSettings } from "../hooks/useSettings";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { cn, randomUUID } from "../lib/utils";
import { formatDayAwareTimestamp } from "../timestampFormat";
import { RakazoAsk, useLiveT3Models } from "./RakazoAsk";
import { modelName, type T3Catalog } from "./RakazoAsk.logic";
import { RakazoChat } from "./RakazoChat";
import { RakazoModelPicker, useShownModelName, useSubstituteWarning } from "./RakazoModelPicker";
import { RakazoPlan } from "./RakazoPlan";
import { RakazoTaskActions, useRakazoTaskActions } from "./RakazoTaskActions";
import {
  forgetVisit,
  openVisit,
  replyKeyOf,
  type RakazoVisit,
  setApprovalInFlight,
  useEveryOpenQuestionAnswered,
  useMustWait,
} from "./RakazoVisit";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "./ui/alert";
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
import { Spinner } from "./ui/spinner";

function useLabels(): Record<string, string> {
  const gt = useGT();
  return {
    attention: gt`Needs you`,
    active: gt`In progress`,
    closed: gt`Closed`,
    planning: gt`Planning`,
    starting: gt`Starting`,
    working: gt`Working`,
    idle: gt`Idle`,
    computer_broken: gt`Computer not working`,
    checking: gt`Checking`,
    plan_ready: gt`Plan ready`,
    new: gt`New`,
    answered: gt`Answered`,
    asking: gt`Waiting for input`,
    stopped: gt`Stopped`,
    changed: gt`Changes ready`,
    check_failed: gt`Check failed`,
    check_interrupted: gt`Check interrupted`,
    verified: gt`Checks passed`,
    accepted: gt`Accepted`,
    branch_removed: gt`Accepted, branch removed`,
    failed: gt`Failed`,
    interrupted: gt`Interrupted`,
    drifted: gt`Workspace changed`,
    archived: gt`Archived`,
    queued: gt`Queued`,
    running: gt`Running`,
    passed: gt`Passed`,
  };
}

type Evidence = Extract<RakazoState, { kind: "ready" }>["data"]["evidence"];

type WriteStatus =
  | { kind: "sending" | "failed" }
  | { kind: "rejected"; message: string; revision?: number };

const AGENT_STATUSES = new Set(["starting", "planning", "working", "checking"]);
// A run is open and keeps its model, so the next turn's model waits until it ends.
const RUN_STATUSES = new Set(["starting", "planning", "working", "asking"]);

/**
 * Rakazo drops a message that arrives just before a stop, and refuses the bot's writes while a check
 * or a recovery holds the task's files.
 */
const HOLDS_MESSAGES: ReadonlySet<TaskOffer["kind"]> = new Set(["stop", "recover", "check"]);

/** What a task saves as its own once this pick is answered. */
function ownAfter(pick: TaskModelPick) {
  return pick.followBot ? null : pick;
}

/** A write the person asked for, its failure in place, and a retry that replays its keys. */
function WriteAction({
  status,
  failure,
  offered,
  writing,
  outdated = false,
  repeatable = false,
  idle,
  busy,
  onPress,
}: {
  status: WriteStatus | undefined;
  failure?: ReactNode;
  offered: boolean;
  writing: boolean;
  outdated?: boolean;
  repeatable?: boolean;
  idle: ReactNode;
  busy: ReactNode;
  onPress: () => void;
}) {
  const waiting = writing || (outdated && !(status?.kind === "failed" && repeatable));
  return (
    <>
      {status && status.kind !== "sending" && (
        <p role="alert" className="flex items-start gap-1.5 text-destructive-foreground text-sm">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          {status.kind === "rejected" ? (
            <>
              {status.revision !== undefined && (
                <span className="shrink-0 font-medium">
                  <T>Revision</T> {status.revision}
                </span>
              )}
              {status.message}
            </>
          ) : (
            (failure ?? <T>Rakazo didn't answer. A retry repeats the same request.</T>)
          )}
        </p>
      )}
      {offered && (
        <div className="flex justify-end">
          <Button
            size="sm"
            aria-disabled={waiting || undefined}
            onClick={() => {
              if (!waiting) onPress();
            }}
          >
            {status?.kind === "sending" ? (
              <>
                <Spinner />
                {busy}
              </>
            ) : status?.kind === "failed" ? (
              <T>Try again</T>
            ) : (
              idle
            )}
          </Button>
        </div>
      )}
    </>
  );
}

function PlanWriteAction({
  visit,
  replyKey,
  phase,
  chat,
  approval,
  status,
  writing,
  outdated,
  repeatable,
  onApprove,
}: {
  visit: RakazoVisit;
  replyKey: string;
  phase: string;
  chat: TaskChat | null;
  approval: PlanApproval | null;
  status: WriteStatus | undefined;
  writing: boolean;
  outdated: boolean;
  repeatable: boolean;
  onApprove: (approval: PlanApproval) => void;
}) {
  const gt = useGT();
  const mustWait = useMustWait("approve", visit, replyKey, phase, chat);
  return (
    <>
      {approval && mustWait && status?.kind !== "sending" && (
        <p className="text-muted-foreground text-sm">
          <T>Available when the current work ends.</T>
        </p>
      )}
      <WriteAction
        status={status}
        offered={approval !== null}
        writing={writing || mustWait}
        outdated={outdated}
        repeatable={repeatable}
        idle={
          <>
            <CheckIcon />
            {gt`Approve plan v${{ version: approval?.planVersion ?? 0 }}`}
          </>
        }
        busy={<T>Approving…</T>}
        onPress={() => approval && onApprove(approval)}
      />
    </>
  );
}

type Outage = { retrying: boolean; lastReadAt: string | null };

function OutageWords({ outage }: { outage: Outage | null }) {
  return outage?.retrying ? (
    <T>Rakazo disconnected. Trying again…</T>
  ) : (
    <T>Rakazo disconnected. Check your connection and refresh.</T>
  );
}

function OutageLine({ outage }: { outage: Outage }) {
  const gt = useGT();
  const resolve = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center gap-x-1.5 border-t px-4 py-2 text-sm md:px-6"
    >
      <CircleAlertIcon className="size-3.5 shrink-0 text-warning-foreground" />
      <span className="text-warning-foreground">
        <OutageWords outage={outage} />
      </span>
      {outage.lastReadAt && (
        <span className="text-muted-foreground">
          {gt`Last read: ${{ time: formatDayAwareTimestamp(outage.lastReadAt, timestampFormat, undefined, undefined, resolve) }}`}
        </span>
      )}
    </div>
  );
}

function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}

function BaseRef({ branch, commit }: { branch: string; commit?: string | undefined }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 font-mono text-muted-foreground text-xs">
      <span className="flex min-w-0 items-center gap-1 wrap-anywhere">
        <GitBranchIcon className="size-3 shrink-0" />
        {branch}
      </span>
      {commit && (
        <span className="flex items-center gap-1">
          <GitCommitHorizontalIcon className="size-3 shrink-0" />
          {commit.slice(0, 7)}
        </span>
      )}
    </span>
  );
}

function BrokenComputerNotice({ origin, bots }: { origin: string; bots: BrokenComputer["bots"] }) {
  const gt = useGT();
  const names = new Intl.ListFormat(useLocale(), { type: "conjunction" }).format(
    bots.map((bot) => bot.name),
  );
  return (
    <Alert variant="warning" role="status">
      <CircleAlertIcon />
      <AlertTitle className="wrap-anywhere">
        {gt`The computer used by ${{ names }} isn't working.`}
      </AlertTitle>
      <AlertDescription>
        <T>Open the computer in Rakazo and restart it. If that fails, restore its last save.</T>
      </AlertDescription>
      <AlertAction>
        <a
          className="inline-flex items-center gap-1 underline"
          href={origin + "/app/" + encodeURIComponent(bots[0].id)}
          target="_blank"
          rel="noreferrer"
        >
          <T>Open in Rakazo</T>
          <ArrowUpRightIcon className="size-3.5" />
        </a>
      </AlertAction>
    </Alert>
  );
}

/** The row turns into the one change an import makes: a project in this workspace. */
function ImportReview({
  labelId,
  workspace,
  account,
  repository,
  status,
  refusal,
  unreachable,
  onCancel,
  onConfirm,
}: {
  labelId: string;
  workspace: string;
  account: string | undefined;
  repository: AvailableRepository;
  status: "open" | "sending" | "failed";
  refusal: string | undefined;
  unreachable: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const sending = status === "sending";
  const restore = repository.archived !== null;
  return (
    <div
      role="group"
      tabIndex={-1}
      ref={focusOnMount}
      aria-labelledby={`${labelId}-project ${labelId}-workspace`}
      aria-busy={sending}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || sending) return;
        event.stopPropagation();
        onCancel();
      }}
      className="grid gap-2 bg-accent/40 px-3 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <p id={`${labelId}-workspace`} className="wrap-anywhere text-muted-foreground text-xs">
        <span className="font-medium text-foreground">{workspace}</span>
        {account && ` · ${account}`}
      </p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-diff-addition px-2 py-1.5 text-sm">
        {restore ? (
          <ArchiveRestoreIcon className="size-3.5 shrink-0 text-success-foreground" />
        ) : (
          <PlusIcon className="size-3.5 shrink-0 text-success-foreground" />
        )}
        <span className="text-muted-foreground">
          <T>Project</T>
        </span>
        <span id={`${labelId}-project`} className="wrap-anywhere font-medium">
          {repository.name}
        </span>
        <BaseRef
          branch={repository.defaultBaseRef}
          commit={repository.archived?.defaultBaseCommit}
        />
      </p>
      {(refusal || status === "failed") && (
        <p
          role="alert"
          className="flex items-start gap-1.5 wrap-anywhere text-destructive-foreground text-sm"
        >
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          {refusal ?? <T>Rakazo didn't answer. A retry won't add a second project.</T>}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="me-auto text-muted-foreground text-xs">
          <T>No task starts.</T>
        </span>
        <Button
          variant="outline"
          size="sm"
          aria-disabled={sending || undefined}
          onClick={() => {
            if (!sending) onCancel();
          }}
        >
          <T>Cancel</T>
        </Button>
        <Button size="sm" aria-disabled={sending || unreachable || undefined} onClick={onConfirm}>
          {sending ? (
            <>
              <Spinner />
              {restore ? <T>Restoring…</T> : <T>Importing…</T>}
            </>
          ) : status === "failed" ? (
            <T>Try again</T>
          ) : restore ? (
            <T>Restore project</T>
          ) : (
            <T>Import project</T>
          )}
        </Button>
      </div>
    </div>
  );
}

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
      if (form.isConnected) onSignedIn({ ...session, resumeId: randomUUID() });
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

function makeClient(origin: string, token?: string, userId?: string) {
  if (rakazoDesktopUrl && !token) return null;
  try {
    return rakazoClient(
      origin,
      window.fetch.bind(window),
      import.meta.env.VITE_RAKAZO_API_ORIGIN?.trim(),
      rakazoDesktopUrl && token ? { url: rakazoDesktopUrl, token } : undefined,
      userId,
    );
  } catch {
    return null;
  }
}

export default function RakazoHomeRoute({ origin }: { origin: string }) {
  return <RakazoHome origin={origin} t3Models={useLiveT3Models()} />;
}

export function RakazoHome({ origin, t3Models }: { origin: string; t3Models: T3Catalog }) {
  const gt = useGT();
  const labels = useLabels();
  const [state, setState] = useState<RakazoState>({ kind: "loading" });
  const [request, setRequest] = useState<ReadRequest>({ selection: {} });
  const { selection } = request;
  const select = (next: RakazoSelection) => setRequest({ selection: next });
  // What the selection opened, so a reread keeps a default project when Rakazo's order changes.
  const opened = useRef(request);
  const [signals] = useState(workspaceSignals);
  const [retries] = useState(rakazoRetries);
  const [outage, setOutage] = useState<Outage | null>(null);
  const unreachable = outage !== null;
  const lastReadAt = useRef<string | null>(null);
  const [broken, setBroken] = useState<BrokenComputers | null>(null);
  const [query, setQuery] = useState("");
  const [session, setSession] = useState<HeldSession | null>();
  // Only asks whose the session is. The visit's client does the rest.
  const [connection, setConnection] = useState(() => makeClient(origin));
  const [visit, setVisit] = useState<RakazoVisit | null>(null);
  const client = visit?.rakazo;
  const restoring = Boolean(rakazoDesktopUrl && session === undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read the encrypted desktop session before offering sign-in
  useEffect(() => {
    if (!rakazoDesktopUrl) return;
    let active = true;
    void rakazoSessions(origin)
      .restore()
      .then((saved) => {
        if (!active) return;
        setSession(saved);
        setConnection(() => makeClient(origin, saved?.token));
      });
    return () => {
      active = false;
    };
  }, [origin]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- secure storage gives no signal when it works again, so an unsaved sign-in is saved again when T3 is back in use, which can be as soon as the warning shows
  useLayoutEffect(() => {
    if (!session || session.saved) return;
    const saveAgain = () => {
      void rakazoSessions(origin)
        .saveAgain(session)
        .then((saved) => {
          if (saved) setSession((shown) => (shown === session ? { ...session, saved } : shown));
        });
    };
    const stopResume = window.desktopBridge?.onSystemResume?.(saveAgain);
    window.addEventListener("focus", saveAgain);
    window.addEventListener("online", saveAgain);
    document.addEventListener("visibilitychange", saveAgain);
    return () => {
      stopResume?.();
      window.removeEventListener("focus", saveAgain);
      window.removeEventListener("online", saveAgain);
      document.removeEventListener("visibilitychange", saveAgain);
    };
  }, [origin, session]);
  // One import at a time, bound to the workspace it was reviewed in.
  const [review, setReview] = useState<{
    spaceId: string;
    repositoryKey: string;
    archivedAt: string | undefined;
    status: "open" | "sending" | "failed";
    refusal?: string;
  } | null>(null);
  const pendingImport = useRef<AbortController | null>(null);
  // One approval or acceptance at a time, kept with its keys so a retry replays it.
  const [approving, setApproving] = useState<{
    approval: PlanApproval;
    status: WriteStatus;
  } | null>(null);
  const [approved, setApproved] = useState<PlanApproval | null>(null);
  const [readBeforeGoAhead, setReadBeforeGoAhead] = useState<Evidence>(null);
  const [justAcceptedId, setJustAcceptedId] = useState<string | null>(null);
  const [accepting, setAccepting] = useState<{
    taskId: string;
    candidateId: string;
    operationKey: string;
    status: WriteStatus;
  } | null>(null);
  // The last model picked for a task's next turn, shown until a read carries the saved version.
  const [switching, setSwitching] = useState<{
    taskId: string;
    pick: TaskModelPick;
    status: WriteStatus | { kind: "saved"; version: number };
  } | null>(null);
  // The last pick made while another is being saved. It is sent once that one is answered.
  const queuedPick = useRef<TaskModelPick | null>(null);
  const nextTurnControl = useRef<HTMLSpanElement>(null);
  const warnOfSubstitute = useSubstituteWarning(t3Models);
  const shownModelName = useShownModelName(t3Models);
  const pendingWrite = useRef<AbortController | null>(null);
  const [focusAfter, setFocusAfter] = useState<
    { repositoryKey: string } | { projectId: string } | null
  >(null);
  const reviewLabelId = useId();
  const signedIn = Boolean(rakazoDesktopUrl && connection);
  const retry = () => setRequest({ ...opened.current });
  function reconnect(next: ReadRequest) {
    signals.close();
    setState(outdateNewTaskModels);
    setRequest(next);
  }
  function refresh() {
    retries.reset();
    reconnect({ selection: opened.current.selection });
  }
  const taskControls = useRakazoTaskActions(client, retry);
  function dropPending() {
    pendingImport.current?.abort();
    pendingImport.current = null;
    pendingWrite.current?.abort();
    pendingWrite.current = null;
    setReview(null);
    setFocusAfter(null);
    setApproving(null);
    setAccepting(null);
    queuedPick.current = null;
    setSwitching(null);
    taskControls.drop();
    setBroken(null);
    retries.reset();
    setOutage(null);
  }
  /** Opens a selection with nothing on screen left from the last one. */
  function openAt(next: RakazoSelection) {
    dropPending();
    setState({ kind: "loading" });
    setQuery("");
    select(next);
  }
  async function connect(next: DesktopSession) {
    forgetVisit();
    const saved = await rakazoSessions(origin).save(next);
    setVisit(null);
    setSession({ ...next, saved });
    // The oRPC proxy is callable, so passing it directly would invoke it as a state updater.
    setConnection(() => makeClient(origin, next.token));
    openAt({});
  }
  function disconnectSession(resumeId: string) {
    forgetVisit();
    signals.close();
    setVisit(null);
    setSession(undefined);
    setConnection(null);
    openAt({});
    void rakazoSessions(origin)
      .clear(resumeId)
      .then(() => setSession(null));
  }
  function signOut() {
    if (!rakazoDesktopUrl || !session) return;
    const { token } = session;
    disconnectSession(session.resumeId);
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
  function refusalOf(
    outcome: Awaited<ReturnType<typeof approvePlan | typeof acceptChange>>,
    project: { name: string },
  ) {
    if (outcome.kind === "rejected") return outcome.message;
    if (outcome.kind === "refused")
      return gt`Rakazo denied access to ${{ repository: project.name }}`;
    if (outcome.kind === "unaccepted")
      return gt`This change isn't accepted in Rakazo. Check it before you accept again.`;
    return null;
  }
  function confirmImport(spaceId: string, repository: AvailableRepository) {
    if (!client || unreachable || pendingImport.current) return;
    const run = new AbortController();
    pendingImport.current = run;
    const { repositoryKey } = repository;
    const reviewed = { spaceId, repositoryKey, archivedAt: repository.archived?.archivedAt };
    setReview({ ...reviewed, status: "sending" });
    void importRepository(client, spaceId, repository, run.signal).then(
      (outcome) => {
        if (pendingImport.current !== run) return;
        pendingImport.current = null;
        if (outcome.kind === "rejected") {
          setReview({ ...reviewed, status: "open", refusal: outcome.message });
          retry();
          return;
        }
        setReview(null);
        if (outcome.kind !== "saved") {
          if (outcome.kind === "refused")
            toastManager.add({
              type: "warning",
              title: gt`Rakazo denied access to ${{ repository: repository.name }}`,
            });
          setFocusAfter({ repositoryKey });
          retry();
          return;
        }
        const { project } = outcome;
        toastManager.add({
          type: "success",
          title: repository.archived
            ? gt`Restored ${{ project: project.name }}`
            : gt`Imported ${{ project: project.name }}`,
        });
        setFocusAfter({ projectId: project.id });
        setQuery("");
        setState({ kind: "loading" });
        select({ spaceId, projectId: project.id });
      },
      () => {
        if (pendingImport.current !== run) return;
        pendingImport.current = null;
        setReview({ ...reviewed, status: "failed" });
      },
    );
  }

  function approve(spaceId: string, project: { name: string }, approval: PlanApproval) {
    if (!visit || pendingWrite.current) return;
    const run = new AbortController();
    pendingWrite.current = run;
    setApproving({ approval, status: { kind: "sending" } });
    const setInFlight = (inFlight: boolean) =>
      setApprovalInFlight(visit, spaceId, approval.taskId, inFlight);
    setInFlight(true);
    void approvePlan(visit.rakazo, spaceId, approval, run.signal).then(
      (outcome) => {
        setInFlight(false);
        if (pendingWrite.current !== run) return;
        pendingWrite.current = null;
        const message = refusalOf(outcome, project);
        setApproving(message === null ? null : { approval, status: { kind: "rejected", message } });
        if (outcome.kind === "approved") setApproved(approval);
        retry();
      },
      () => {
        setInFlight(false);
        if (pendingWrite.current !== run) return;
        pendingWrite.current = null;
        setApproving({ approval, status: { kind: "failed" } });
      },
    );
  }
  function accept(
    spaceId: string,
    project: { name: string },
    target: { taskId: string; candidateId: string },
    revision: number,
  ) {
    if (!client || pendingWrite.current) return;
    const operationKey =
      accepting?.candidateId === target.candidateId && accepting.status.kind === "failed"
        ? accepting.operationKey
        : `accept:${randomUUID()}`;
    const run = new AbortController();
    pendingWrite.current = run;
    setAccepting({ ...target, operationKey, status: { kind: "sending" } });
    void acceptChange(client, spaceId, target, operationKey, run.signal).then(
      (outcome) => {
        if (pendingWrite.current !== run) return;
        pendingWrite.current = null;
        const message = refusalOf(outcome, project);
        setAccepting(
          message === null
            ? null
            : { ...target, operationKey, status: { kind: "rejected", message, revision } },
        );
        if (outcome.kind === "accepted") setJustAcceptedId(target.candidateId);
        if (outcome.kind === "accepted" && !outcome.branchGone)
          toastManager.add({
            type: "success",
            title: gt`Accepted on ${{ branch: outcome.branch }}`,
          });
        retry();
      },
      () => {
        if (pendingWrite.current !== run) return;
        pendingWrite.current = null;
        setAccepting({ ...target, operationKey, status: { kind: "failed" } });
      },
    );
  }

  async function switchModel(
    spaceId: string,
    taskId: string,
    firstPick: TaskModelPick,
    offer: BotOffer,
  ) {
    if (!client) return;
    if (pendingWrite.current) {
      if (switching?.taskId !== taskId || switching.status.kind !== "sending") return;
      queuedPick.current = firstPick;
      setSwitching({ taskId, pick: firstPick, status: { kind: "sending" } });
      return;
    }
    const run = new AbortController();
    pendingWrite.current = run;
    setSwitching({ taskId, pick: firstPick, status: { kind: "sending" } });
    let pick = firstPick;
    let outcome;
    for (;;) {
      outcome = await setTaskModel(client, { spaceId, taskId }, pick, t3Models, run.signal).catch(
        () => ({ kind: "failed" }) as const,
      );
      // The person left the workspace or signed out, so this reply belongs to nothing on screen.
      if (pendingWrite.current !== run) return;
      const next = queuedPick.current;
      queuedPick.current = null;
      if (!next || (outcome.kind === "saved" && savesPick(ownAfter(pick), next))) break;
      pick = next;
    }
    pendingWrite.current = null;
    if (outcome.kind === "failed") {
      setSwitching({ taskId, pick, status: { kind: "failed" } });
      return;
    }
    if (outcome.kind === "refused") setSwitching(null);
    else if (outcome.kind === "saved") {
      setSwitching({ taskId, pick, status: { kind: "saved", version: outcome.version } });
      // Rakazo may report another default by now, and that one is still what was picked.
      const reportsModels = state.kind === "ready" && state.data.reportsModels;
      if (!pick.followBot || !reportsModels) warnOfSubstitute(pick, outcome.substitute, offer);
    } else {
      const message =
        outcome.kind === "rejected"
          ? outcome.message
          : gt`Rakazo no longer offers ${{ model: modelName(t3Models, pick) }}.`;
      setSwitching({ taskId, pick, status: { kind: "rejected", message } });
    }
    retry();
  }

  const enter = useEffectEvent((owner: string | null, entered: RakazoVisit | null) => {
    if (owner === null) {
      // Signed out, or no longer known to be the last account, so nothing waits for the next one.
      dropPending();
      forgetVisit();
      setVisit(null);
      setQuery("");
      opened.current = { selection: {} };
      setState({ kind: "denied", sessionEnded: true });
      return null;
    }
    const current = entered ?? visit;
    const next = openVisit(origin, owner, () => {
      const bound = session ? connection : makeClient(origin, undefined, owner);
      if (!bound) throw new Error("No Rakazo client");
      return bound;
    });
    setVisit(next);
    if (next === current || (!current && !next.project)) return next;
    // An account that comes back opens the project it left. Another one starts on its own default.
    openAt({ ...next.project });
    return null;
  });
  const tryAgain = useEffectEvent(() => reconnect({ selection: opened.current.selection }));
  const lose = useEffectEvent((retrying: boolean) => {
    opened.current = { selection: opened.current.selection };
    setState((shown) => (shown.kind === "ready" ? outdatePage(shown) : { kind: "offline" }));
    setOutage({ retrying, lastReadAt: lastReadAt.current });
    if (retrying) retries.schedule(() => tryAgain());
    else retries.reset();
  });
  const receiveList = useEffectEvent((list: Parameters<typeof showList>[1]) => {
    const next = showList(state, list);
    const everyShownReadLanded = next.kind === "ready" && !next.data.outdated;
    if (everyShownReadLanded) setOutage(null);
    setState((shown) => showList(shown, list));
  });
  const receive = useEffectEvent(
    (next: RakazoState, chosen: RakazoSelection, entered: RakazoVisit | null) => {
      if (next.kind === "dropped") {
        opened.current = { selection: chosen, skipTask: true };
        setState(outdatePage);
        setRequest(opened.current);
        return;
      }
      if (next.kind === "silent") {
        reconnect({ ...opened.current });
        return;
      }
      if (next.kind === "offline") {
        lose(navigator.onLine);
        return;
      }
      if (next.kind === "denied") {
        // Rakazo can refuse a task it lists and still allow its project. Membership of a chosen
        // workspace can also end while the session lives on.
        if (chosen.spaceId !== undefined) {
          const { taskId, ...project } = chosen;
          openAt(taskId === undefined ? {} : project);
          return;
        }
        // A desktop session shows its end only here. A browser's account has just named itself.
        if (session && next.sessionEnded) {
          disconnectSession(session.resumeId);
          return;
        }
        dropPending();
        opened.current = { selection: {} };
        if (session) {
          setState({ kind: "offline" });
          return;
        }
      }
      if (next.kind === "ready") {
        setOutage(null);
        if (signals.hasSpoken()) retries.connected();
        lastReadAt.current = new Date().toISOString();
        setJustAcceptedId(null);
      }
      if (next.kind === "ready" && next.data.project) {
        const project = { spaceId: next.data.workspace.id, projectId: next.data.project.id };
        opened.current = { ...opened.current, selection: { ...chosen, ...project } };
        if (entered) entered.project = project;
        const { task, evidence, chat } = next.data;
        if (
          entered &&
          approving?.status.kind === "sending" &&
          approving.approval.taskId === task?.id &&
          evidence &&
          "runIsOpen" in evidence &&
          chat &&
          showsGoAhead(evidence, chat, approving.approval)
        ) {
          pendingWrite.current = null;
          setApprovalInFlight(entered, project.spaceId, task.id, false);
          setApproving(null);
          setApproved(approving.approval);
        }
        if (
          accepting &&
          accepting.candidateId === task?.activeCandidateId &&
          evidence?.kind === "current" &&
          evidence.accepted
        ) {
          if (accepting.status.kind === "sending") pendingWrite.current = null;
          setAccepting(null);
        }
      }
      setState(next);
    },
  );

  const reopen = useEffectEvent(refresh);
  const wake = useEffectEvent(() => {
    if (!outage) signals.replaceIfSilent();
    else if (outage.retrying && document.visibilityState === "visible") refresh();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the stream outlives each selection, so leaving the page has to close it
  useEffect(() => {
    // Timers can stop while the computer sleeps, and a window that kept focus gets no focus event.
    const onWake = () => wake();
    const stopResume = window.desktopBridge?.onSystemResume?.(onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      stopResume?.();
      document.removeEventListener("visibilitychange", onWake);
      signals.close();
      retries.reset();
    };
  }, [signals, retries]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow the selected Rakazo project and stop its reads on navigation
  useEffect(() => {
    opened.current = request;
    retries.cancel();
    if (!connection) return;
    let entered: RakazoVisit | null = null;
    const stop = watchProject(
      async (signal) => {
        const owner = session ? session.resumeId : await readAccount(connection, signal);
        signal.throwIfAborted();
        entered = enter(owner, entered);
        return entered && { client: entered.rakazo, ...request };
      },
      (next) => receive(next, request.selection, entered),
      (taskId) => setState((shown) => withdrawTask(shown, taskId)),
      (list) => receiveList(list),
      setBroken,
      signals,
    );
    const refocus = () => {
      retries.reset();
      setRequest({ ...opened.current });
    };
    const disconnect = () => {
      stop();
      signals.close();
      lose(false);
    };
    window.addEventListener("focus", refocus);
    window.addEventListener("online", reopen);
    window.addEventListener("offline", disconnect);
    return () => {
      window.removeEventListener("focus", refocus);
      window.removeEventListener("online", reopen);
      window.removeEventListener("offline", disconnect);
      stop();
    };
  }, [connection, session, request, signals, retries]);

  const data = state.kind === "ready" ? state.data : null;
  const project = data?.project;
  const task = data?.task;
  const evidence = data?.evidence;
  const run = data?.chat?.run ?? null;
  const detail = evidence && "detail" in evidence ? evidence.detail : null;
  const actions = detail && taskActions(detail, run);
  taskControls.settle(data?.tasks ?? [], detail, actions);
  const planned = evidence && "runIsOpen" in evidence ? evidence : null;
  const goingAhead =
    approving?.status.kind === "sending" &&
    !approving.approval.besideQuestion &&
    approving.approval.taskId === task?.id;
  if (goingAhead && evidence && readBeforeGoAhead !== evidence) setReadBeforeGoAhead(evidence);
  const questionsAnswered = useEveryOpenQuestionAnswered(
    visit,
    replyKeyOf(data?.workspace.id ?? "", task?.id ?? ""),
    data?.chat ?? null,
  );
  const startingAt = startingStatuses(planned?.approval ?? null, approved, {
    goAheadSent: goingAhead || (approving === null && readBeforeGoAhead === evidence),
    questionsAnswered,
  });
  const standing = planned && planStanding(planned, approved, startingAt);
  const shownStatus = (status: string) => (startingAt.has(status) ? "starting" : status);
  const taskStatus = shownStatus(task?.status ?? "");
  const tasks = (data?.tasks ?? []).map((row) =>
    row.id === task?.id ? { ...row, status: shownStatus(row.status) } : row,
  );
  const term = query.trim().toLowerCase();
  const brokenComputers = broken && broken.spaceId === data?.workspace.id ? broken.computers : [];
  const withoutComputer = new Set(
    brokenComputers.flatMap((computer) => computer.bots.map((bot) => bot.id)),
  );
  const roster = (data?.bots ?? [])
    .filter((bot) => bot.name.toLowerCase().includes(term))
    .map((bot) =>
      bot.state === "idle" && withoutComputer.has(bot.id)
        ? { ...bot, state: "computer_broken" as const }
        : bot,
    );
  const matches = tasks.filter(
    (row) => row.title.toLowerCase().includes(term) || row.bot.name.toLowerCase().includes(term),
  );
  const hidden = tasks.filter(
    (row) => taskGroup(row.status) === "attention" && !matches.includes(row),
  ).length;
  // An agent changes the task with every file it saves.
  const updating = useDelayedStatus(
    selection.taskId ?? "",
    data?.outdated && !unreachable && task?.id === selection.taskId ? "outdated" : null,
    1_000,
  );
  const running = tasks.some((row) => row.id === task?.id && RUN_STATUSES.has(row.status));
  const activeReview = review && review.spaceId === data?.workspace.id ? review : null;
  if (
    activeReview &&
    activeReview.status !== "sending" &&
    !data?.availableRepositories.some(
      ({ repositoryKey, archived }) =>
        repositoryKey === activeReview.repositoryKey &&
        archived?.archivedAt === activeReview.archivedAt,
    )
  )
    setReview(null);
  const writing =
    approving?.status.kind === "sending" ||
    accepting?.status.kind === "sending" ||
    switching?.status.kind === "sending" ||
    taskControls.isSending(task?.id);
  const grantsMissing =
    detail !== null &&
    planned?.plan != null &&
    missingGrants(detail, planned.plan).grants.length > 0;
  // Once a grant has landed the task reads "stopped", and only an unchanged newest prompt shows that
  // nothing went on since. Beside a question it still reads "asking".
  const retryStands =
    planned?.plan != null &&
    planned.plan.version === approving?.approval.planVersion &&
    (standing?.kind === "offered" ||
      (standing?.kind === "needs_answer" && approving.approval.besideQuestion && grantsMissing) ||
      (task?.status === "stopped" &&
        planned.promptSeq !== null &&
        planned.promptSeq === approving.approval.promptSeq));
  const heldApproval =
    task &&
    standing?.kind !== "starting" &&
    approving?.approval.taskId === task.id &&
    (approving.status.kind !== "failed" || retryStands)
      ? approving
      : null;
  const approval =
    standing?.kind === "offered"
      ? standing.approval
      : heldApproval && heldApproval.status.kind !== "rejected"
        ? heldApproval.approval
        : null;
  // Beside a change, only a plan that is newer says something the change doesn't.
  const shownPlan =
    planned &&
    (planned.kind === "plan" ||
      planned.plan?.status === "draft" ||
      heldApproval ||
      standing?.kind === "offered" ||
      (standing && planned.planIsNew))
      ? planned.plan
      : null;
  const heldAccept =
    accepting &&
    accepting.taskId === task?.id &&
    (accepting.status.kind === "rejected" ||
      (evidence?.kind === "current" && accepting.candidateId === task.activeCandidateId))
      ? accepting
      : null;
  const acceptOffer =
    evidence?.kind === "current" && evidence.accept?.candidateId !== justAcceptedId
      ? evidence.accept
      : null;
  const acceptTarget = heldAccept?.status.kind === "sending" ? heldAccept : acceptOffer;
  const taskUrl =
    project && task
      ? `${origin}/app/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}`
      : "";
  const nextTurn = evidence && "nextTurn" in evidence ? evidence.nextTurn : null;
  const taskBot = data?.bots.find((bot) => bot.id === task?.bot.id);
  const heldSwitch = task && switching?.taskId === task.id ? switching : null;
  const switchSending = heldSwitch?.status.kind === "sending";
  // A read that began before the save still carries the old model, so the saved pick stands.
  const switchStands =
    switchSending ||
    (heldSwitch?.status.kind === "saved" &&
      nextTurn !== null &&
      nextTurn.version < heldSwitch.status.version);
  const standingPick = heldSwitch && switchStands ? heldSwitch.pick : null;
  const ownModel = standingPick ? ownAfter(standingPick) : (nextTurn?.own ?? null);
  const next = nextTurnShown({
    t3Offer: t3CodeModels(data?.modelConnections ?? null, t3Models, taskBot?.model ?? null),
    bot: taskBot,
    nextTurn,
    own: ownModel,
    standingPick,
    reportsModels: data?.reportsModels ?? false,
    unreachable,
  });
  // An unanswered switch that a later read shows was saved has nothing left to say.
  const switchFailure =
    heldSwitch &&
    (heldSwitch.status.kind === "failed" || heldSwitch.status.kind === "rejected") &&
    nextTurn &&
    !savesPick(nextTurn.own, heldSwitch.pick)
      ? { pick: heldSwitch.pick, status: heldSwitch.status }
      : null;
  const focusProjectId = focusAfter && "projectId" in focusAfter ? focusAfter.projectId : null;
  const focusRepositoryKey =
    focusAfter && "repositoryKey" in focusAfter ? focusAfter.repositoryKey : null;
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Rakazo projects`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden"
    >
      <WorkspacePageHeader electron={isElectron} className="@container/rakazo-header">
        <LayersIcon
          className={cn("size-4 shrink-0 text-primary", data && "@max-lg/rakazo-header:hidden")}
        />
        <h1
          className={cn(
            "truncate font-medium text-sm",
            data && "shrink-0 @max-lg/rakazo-header:sr-only",
          )}
        >
          <T>Rakazo projects</T>
        </h1>
        {data && (
          <Menu>
            <MenuTrigger
              disabled={unreachable}
              render={<Button variant="ghost" size="sm" className="min-w-0 shrink" />}
            >
              <span className="text-muted-foreground @max-lg/rakazo-header:sr-only">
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
                <MenuRadioGroup
                  value={data.workspace.id}
                  onValueChange={(spaceId: string) => openAt({ spaceId })}
                >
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
              <LogOutIcon className="hidden @max-2xl/rakazo-header:block" />
              <span className="@max-2xl/rakazo-header:sr-only">
                <T>Sign out of Rakazo</T>
              </span>
            </Button>
          )}
          {(!rakazoDesktopUrl || signedIn) && (
            <Button variant="outline" size="sm" onClick={refresh}>
              <RefreshCwIcon className="hidden @max-lg/rakazo-header:block" />
              <span className="@max-lg/rakazo-header:sr-only">
                <T>Refresh</T>
              </span>
            </Button>
          )}
        </div>
      </WorkspacePageHeader>
      {session?.saved === false && (
        <div
          role="status"
          className="flex shrink-0 items-center gap-x-1.5 border-t px-4 py-2 text-sm md:px-6"
        >
          <CircleAlertIcon className="size-3.5 shrink-0 text-warning-foreground" />
          <span className="text-warning-foreground">
            <T>
              Desktop secure storage is unavailable, so you'll sign in to Rakazo again after T3 Code
              reloads or quits.
            </T>
          </span>
        </div>
      )}
      {data && outage && <OutageLine outage={outage} />}
      <div
        tabIndex={-1}
        data-workspace-focus-default
        onFocus={(event) => {
          if (focusAfter && event.target !== event.currentTarget) setFocusAfter(null);
        }}
        className="min-h-0 flex-1 overflow-auto scrollbar-gutter-both border-t p-4 outline-none md:p-6"
      >
        {rakazoDesktopUrl && !signedIn && !restoring ? (
          <div className="grid justify-items-center py-12">
            <DesktopSignIn url={rakazoDesktopUrl} onSignedIn={connect} />
          </div>
        ) : !data ? (
          <div className="m-auto grid max-w-lg justify-items-start gap-4 py-12" role="status">
            {restoring || (connection && state.kind === "loading") ? (
              <T>Loading…</T>
            ) : state.kind === "denied" ? (
              <Button
                render={<a href={origin + "/sign-in"} target="_blank" rel="noopener noreferrer" />}
              >
                <T>Sign in to Rakazo</T>
                <ArrowUpRightIcon />
              </Button>
            ) : (
              <OutageWords outage={outage} />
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
                    disabled={unreachable}
                    onValueChange={(projectId) => {
                      if (projectId) {
                        setQuery("");
                        setState({ kind: "loading" });
                        select({ spaceId: data.workspace.id, projectId });
                      }
                    }}
                  >
                    <SelectTrigger
                      aria-label={gt`Project`}
                      autoFocus={project !== undefined && project.id === focusProjectId}
                    >
                      <SelectValue placeholder={gt`Project`} />
                    </SelectTrigger>
                    <SelectPopup className="max-w-[calc(100vw-1rem)] wrap-anywhere">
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
                  <BaseRef branch={project.defaultBaseRef} commit={project.defaultBaseCommit} />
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
            {brokenComputers.length > 0 && (
              <div className="mt-5 grid gap-2">
                {brokenComputers.map((computer) => (
                  <BrokenComputerNotice key={computer.id} origin={origin} bots={computer.bots} />
                ))}
              </div>
            )}
            {project && visit && (
              <RakazoAsk
                key={data.workspace.id + "\n" + project.id}
                visit={visit}
                origin={origin}
                workspace={data.workspace}
                project={project}
                bots={data.bots.filter((bot) => !bot.archived)}
                connections={data.modelConnections}
                newTaskModelsOutdated={data.newTaskModelsOutdated}
                defaultWentStale={signals.replaceIfSilent}
                unreachable={unreachable}
                t3Models={t3Models}
                onCreated={(taskId) => {
                  setQuery("");
                  select({ spaceId: data.workspace.id, projectId: project.id, taskId });
                }}
                onDenied={retry}
                onUnavailable={retry}
              />
            )}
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
                              : bot.state === "computer_broken"
                                ? "text-warning-foreground text-xs"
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
            {data.availableRepositories.length > 0 && (
              <section className="my-5 space-y-2">
                <h2 className="flex items-center gap-2 font-medium text-sm">
                  <T>Repositories</T>
                  <span className="text-muted-foreground">{data.availableRepositories.length}</span>
                </h2>
                <ul className="divide-y overflow-hidden rounded-xl border">
                  {data.availableRepositories.map((repository) => (
                    <li key={repository.repositoryKey}>
                      {activeReview?.repositoryKey === repository.repositoryKey ? (
                        <ImportReview
                          labelId={reviewLabelId}
                          workspace={data.workspace.name}
                          account={session?.email}
                          repository={repository}
                          status={activeReview.status}
                          refusal={activeReview.refusal}
                          unreachable={unreachable}
                          onCancel={() => {
                            setReview(null);
                            setFocusAfter({ repositoryKey: repository.repositoryKey });
                          }}
                          onConfirm={() => confirmImport(data.workspace.id, repository)}
                        />
                      ) : (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                          <span className="wrap-anywhere font-medium text-sm">
                            {repository.name}
                          </span>
                          <BaseRef branch={repository.defaultBaseRef} />
                          <span className="ms-auto flex items-center gap-3 text-muted-foreground text-xs">
                            {repository.archived && labels.archived}
                            <Button
                              variant="outline"
                              size="sm"
                              autoFocus={repository.repositoryKey === focusRepositoryKey}
                              disabled={activeReview?.status === "sending"}
                              onClick={() => {
                                setFocusAfter(null);
                                setReview({
                                  spaceId: data.workspace.id,
                                  repositoryKey: repository.repositoryKey,
                                  archivedAt: repository.archived?.archivedAt,
                                  status: "open",
                                });
                              }}
                            >
                              {repository.archived ? <T>Restore…</T> : <T>Import…</T>}
                              <span className="sr-only"> {repository.name}</span>
                            </Button>
                          </span>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {term && !roster.length && !tasks.length ? (
              <p className="py-6 text-muted-foreground text-sm">
                <T>No matching bots</T>
              </p>
            ) : !project ? (
              data.projectAccessDenied ? (
                <p className="border-t py-4 text-muted-foreground text-sm">
                  <T>This account has no project access in this workspace.</T>
                </p>
              ) : (
                !data.availableRepositories.length && (
                  <p className="border-t py-4 text-muted-foreground text-sm">
                    <T>No project available</T>
                  </p>
                )
              )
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
                  {(["attention", "active", "tasks", "closed"] as const).map((group) => {
                    const rows = matches.filter((row) => taskGroup(row.status) === group);
                    if (!rows.length) return null;
                    return (
                      <section key={group}>
                        <h2 className="mb-2 flex gap-2 font-medium text-sm">
                          {group === "tasks" ? <T>Tasks</T> : labels[group]}{" "}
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
                                    row.status === "check_failed" || row.status === "failed"
                                      ? "text-destructive-foreground"
                                      : undefined
                                  }
                                >
                                  {labels[row.status] ?? gt`Unknown`}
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
                      {updating && (
                        <span className="text-muted-foreground text-sm">
                          <T>Updating…</T>
                        </span>
                      )}
                      {selection.taskId === task?.id && (
                        <a
                          className="inline-flex items-center gap-1 text-sm underline"
                          target="_blank"
                          rel="noreferrer"
                          href={taskUrl}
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
                      {Array.from(new Set(tasks.map((row) => row.status))).map((status) => {
                        const count = tasks.filter((row) => row.status === status).length;
                        return (
                          <div
                            key={status}
                            className="grid grid-cols-[8rem_1fr_2rem] items-center gap-2 text-xs"
                          >
                            <span>{labels[status] ?? gt`Unknown`}</span>
                            <div className="h-2 overflow-hidden rounded-full bg-muted">
                              <div
                                className={
                                  status === "check_failed" || status === "failed"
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
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-sm">
                          {AGENT_STATUSES.has(taskStatus) && (
                            <CircleDotIcon className="size-3.5 text-primary" />
                          )}
                          <span
                            className={
                              task.status === "check_failed" || task.status === "failed"
                                ? "text-destructive-foreground"
                                : "text-foreground"
                            }
                          >
                            {labels[taskStatus] ?? gt`Unknown`}
                          </span>
                          <span className="wrap-anywhere">{task.bot.name}</span>
                          {next.shown && task.phase !== "archived" && (
                            <span
                              ref={nextTurnControl}
                              className="ms-auto flex min-w-0 items-center gap-1.5 text-xs"
                            >
                              <T>Next turn</T>
                              {next.canPick ? (
                                <RakazoModelPicker
                                  key={task.id}
                                  t3Models={t3Models}
                                  offer={next.offer}
                                  botName={task.bot.name}
                                  value={next.shown}
                                  current={next.current}
                                  disabled={unreachable || running || (writing && !switchSending)}
                                  size="xs"
                                  popupAlign="end"
                                  popupSide="top"
                                  labelFor={(model) => gt`Model for the next turn: ${{ model }}`}
                                  onPick={(pick) => {
                                    if (!savesPick(ownModel, pick))
                                      void switchModel(
                                        data.workspace.id,
                                        task.id,
                                        pick,
                                        next.offer,
                                      );
                                  }}
                                />
                              ) : (
                                <span className="wrap-anywhere text-foreground">
                                  {shownModelName(next.shown, task.bot.name)}
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                        {switchFailure && (
                          <WriteAction
                            status={switchFailure.status}
                            failure={
                              switchFailure.pick.followBot
                                ? gt`Rakazo didn't answer. The next turn may not run on ${{ bot: task.bot.name }}'s default model.`
                                : gt`Rakazo didn't answer. The next turn may not run on ${{ model: modelName(t3Models, switchFailure.pick) }}.`
                            }
                            offered={switchFailure.status.kind === "failed" && !running}
                            writing={writing || unreachable}
                            idle={null}
                            busy={null}
                            onPress={() => {
                              // This button leaves with its alert, so focus goes to the picker it retried.
                              nextTurnControl.current?.querySelector("button")?.focus();
                              void switchModel(
                                data.workspace.id,
                                task.id,
                                switchFailure.pick,
                                next.offer,
                              );
                            }}
                          />
                        )}
                        {evidence &&
                          "interruptionReason" in evidence &&
                          evidence.interruptionReason && (
                            <p
                              role="alert"
                              className="flex items-start gap-1.5 wrap-anywhere text-destructive-foreground text-sm"
                            >
                              <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                              {evidence.interruptionReason}
                            </p>
                          )}
                        {visit && detail && (
                          <RakazoTaskActions
                            // RakazoChat below is a sibling keyed by the task alone.
                            key={task.id + ":actions"}
                            visit={visit}
                            controls={taskControls}
                            spaceId={data.workspace.id}
                            projectName={project.name}
                            botName={task.bot.name}
                            detail={detail}
                            run={run}
                            starting={taskStatus === "starting"}
                            writing={writing}
                            outdated={data.outdated}
                            unreachable={unreachable}
                          />
                        )}
                        {visit && shownPlan && (
                          <RakazoPlan plan={shownPlan}>
                            <PlanWriteAction
                              visit={visit}
                              replyKey={replyKeyOf(data.workspace.id, task.id)}
                              phase={task.phase}
                              chat={data.chat}
                              approval={approval}
                              status={heldApproval?.status}
                              writing={writing || unreachable}
                              outdated={data.outdated}
                              repeatable={!data.wentOn}
                              onApprove={(next) => approve(data.workspace.id, project, next)}
                            />
                            {standing && standing.kind !== "offered" && !heldApproval && (
                              <p className="flex items-start gap-1.5 text-sm">
                                <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-success-foreground" />
                                {standing.kind === "needs_answer"
                                  ? gt`Plan v${{ version: shownPlan.version }} is approved. ${{ bot: task.bot.name }} still needs your answer to go on.`
                                  : gt`Plan v${{ version: shownPlan.version }} is approved. ${{ bot: task.bot.name }} is starting…`}
                              </p>
                            )}
                          </RakazoPlan>
                        )}
                        {evidence?.kind === "changed" ? (
                          <T>Task changed. Refresh to review.</T>
                        ) : evidence?.kind === "empty" ? (
                          !evidence.hasAnswer && <T>No patch yet</T>
                        ) : (
                          evidence?.kind === "current" && (
                            <>
                              <div className="flex items-center gap-2 font-medium text-sm">
                                <T>Revision</T> {evidence.sequence}
                              </div>
                              <div className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-3">
                                <h3 className="font-medium text-sm">
                                  <T>Local checks</T>
                                </h3>
                                <span className="text-muted-foreground text-xs">
                                  <T>Remote CI unavailable</T>
                                </span>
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
                              {evidence.accepted && (
                                <p className="flex flex-wrap items-center gap-2 text-sm">
                                  {evidence.accepted.branchGone ? (
                                    <span className="text-warning-foreground">
                                      {labels.branch_removed}
                                    </span>
                                  ) : (
                                    <span className="text-success-foreground">
                                      {labels.accepted}
                                    </span>
                                  )}
                                  <BaseRef
                                    branch={evidence.accepted.branch}
                                    commit={evidence.accepted.commit ?? undefined}
                                  />
                                </p>
                              )}
                            </>
                          )
                        )}
                        <WriteAction
                          status={heldAccept?.status}
                          failure={
                            acceptOffer ? undefined : (
                              <T>Rakazo didn't answer. This change may not be accepted.</T>
                            )
                          }
                          offered={acceptTarget !== null}
                          writing={writing || unreachable}
                          outdated={data.outdated}
                          idle={
                            <>
                              <GitBranchIcon />
                              <T>Accept on new branch</T>
                            </>
                          }
                          busy={<T>Accepting…</T>}
                          onPress={() =>
                            acceptTarget &&
                            evidence?.kind === "current" &&
                            accept(
                              data.workspace.id,
                              project,
                              {
                                taskId: acceptTarget.taskId,
                                candidateId: acceptTarget.candidateId,
                              },
                              evidence.sequence,
                            )
                          }
                        />
                        {visit && (
                          <RakazoChat
                            key={task.id}
                            visit={visit}
                            workspaceId={data.workspace.id}
                            project={project}
                            task={task}
                            chat={data.chat}
                            unreachable={unreachable}
                            errorShownWithRetry={Boolean(actions?.retry?.error)}
                            taskIsBusy={
                              switchSending || taskControls.isSending(task.id, HOLDS_MESSAGES)
                            }
                            taskUrl={taskUrl}
                            onChanged={retry}
                          />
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
