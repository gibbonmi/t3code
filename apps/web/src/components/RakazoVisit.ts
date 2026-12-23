import type {
  AskRequest,
  ListedTask,
  rakazoClient,
  RakazoSelection,
  TaskModelPick,
} from "@t3tools/client-runtime/rakazo";

/** The unsent words for one project, with the bot they are for. */
export type SavedAsk = {
  text?: string;
  caret?: Parameters<HTMLTextAreaElement["setSelectionRange"]>;
  bot?: { id: string; name: string };
  models?: Readonly<Record<string, TaskModelPick>>;
  /** Asks no created task has settled. Each may have saved one, so the same ask replays its key. */
  unsettled?: ReadonlyArray<{ request: AskRequest; clientNonce: string; answered: boolean }>;
};

export type LastTask = {
  place: Required<RakazoSelection>;
  seen: Pick<ListedTask, "title" | "status" | "activeCandidateId"> | null;
};

/** One account's use of one Rakazo, in memory only. Its client acts as that account or not at all. */
export type RakazoVisit = {
  readonly origin: string;
  /** The account Rakazo named, or one desktop sign-in. */
  readonly owner: string;
  readonly rakazo: NonNullable<ReturnType<typeof rakazoClient>>;
  readonly asks: Map<string, SavedAsk>;
  /** What this account last opened, as ids only, so Rakazo decides again what they show. */
  place?: RakazoSelection;
  lastTask?: LastTask | null;
  note?: string;
};

let kept: RakazoVisit | null = null;

/** The visit this account is on or left. Another account's is dropped. */
export function openVisit(
  origin: string,
  owner: string,
  makeClient: () => RakazoVisit["rakazo"],
): RakazoVisit {
  if (kept?.owner !== owner || kept.origin !== origin)
    kept = { origin, owner, rakazo: makeClient(), asks: new Map() };
  return kept;
}

export function keepPlace(visit: RakazoVisit | null, place: RakazoSelection) {
  if (visit) visit.place = place;
}

export function keepLastTask(visit: RakazoVisit | null, lastTask: LastTask | null) {
  if (visit) visit.lastTask = lastTask;
}

export function forgetVisit() {
  kept = null;
}

export function writeNote(visit: RakazoVisit, note: string) {
  visit.note = note;
}
