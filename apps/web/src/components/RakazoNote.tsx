import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { T, useGT } from "gt-react";
import { StickyNoteIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { registerCommands } from "../shortcuts/dispatcher";
import { type RakazoVisit, writeNote } from "./RakazoVisit";
import { Button } from "./ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "./ui/popover";
import { Textarea } from "./ui/textarea";

// Browsers can send what is typed to a spelling or writing service, or save it with the tab.
const KEPT_FROM_BROWSER_FEATURES = {
  autoComplete: "off",
  spellCheck: false,
  writingsuggestions: "false",
} as const;

function putCursorLast(textarea: HTMLTextAreaElement | null) {
  textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
}

function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}

function inPopup({ target }: Event) {
  return target instanceof Element && target.closest('[data-slot$="-popup"]') !== null;
}

/** Reads the note when it mounts, and writes every keystroke back so that no way out loses a word. */
function NoteText({ visit, describedBy }: { visit: RakazoVisit; describedBy: string }) {
  const gt = useGT();
  const [openedWith] = useState(visit.note);
  return (
    <Textarea
      ref={putCursorLast}
      aria-label={gt`Private note`}
      aria-describedby={describedBy}
      {...KEPT_FROM_BROWSER_FEATURES}
      // The next key must land here and not in the draft, so this can't wait for the popup's own focus.
      autoFocus
      rows={4}
      defaultValue={openedWith}
      onChange={(event) => writeNote(visit, event.target.value)}
    />
  );
}

/** One private note for the account on this visit. The page keeps it in memory and does nothing with it. */
export function RakazoNote({
  visit,
  accountChecked,
  open,
  setOpen,
}: {
  visit: RakazoVisit;
  /** False while the account is in doubt, and the words stay hidden. */
  accountChecked: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const gt = useGT();
  const lifetimeId = useId();
  // A new textarea for each cleared note, because the old one's undo history still holds the words.
  const [clears, setClears] = useState(0);
  const popover = useRef<PopoverPrimitive.Root.Actions | null>(null);
  const cameFrom = useRef<Element | null>(null);

  function change(next: boolean) {
    if (next) {
      cameFrom.current = document.activeElement;
      setOpen(true);
      return;
    }
    // No exit fade: the words leave the screen, and the focus goes back, at once. The popover drops
    // an unmount asked for before it has drawn itself closed.
    flushSync(() => setOpen(false));
    popover.current?.unmount();
  }
  function returnFocus() {
    const element = cameFrom.current;
    return element instanceof HTMLElement && element !== document.body && element.isConnected
      ? element
      : true;
  }
  const toggleFromKeys = useEffectEvent((event: KeyboardEvent) => {
    // Always claim the shortcut, or the browser opens its save dialog.
    event.preventDefault();
    if (!event.repeat && (open || !inPopup(event))) change(!open);
  });
  const keepUndoInNote = useEffectEvent((event: InputEvent) => {
    // Chromium and WebKit keep one undo history for the page. Past the note's own edits it would
    // change the draft and take the focus there. The event's target is the field about to change.
    const rewinds = event.inputType === "historyUndo" || event.inputType === "historyRedo";
    if (open && rewinds && !inPopup(event)) event.preventDefault();
  });
  const hide = useEffectEvent(() => change(false));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window listeners: the note's shortcut, its undo, and hiding it from whoever comes back
  useEffect(() => {
    const hideNote = () => hide();
    const holdUndo = (event: InputEvent) => keepUndoInNote(event);
    // Trial only: borrows the stash shortcut, which has no composer to act on here.
    const release = registerCommands(
      { "composer.stash": (event) => toggleFromKeys(event) },
      { capture: true },
    );
    window.addEventListener("beforeinput", holdUndo, true);
    window.addEventListener("blur", hideNote);
    return () => {
      release();
      window.removeEventListener("beforeinput", holdUndo, true);
      window.removeEventListener("blur", hideNote);
    };
  }, []);

  return (
    <Popover open={open} onOpenChange={change} actionsRef={popover}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            // A press would take the focus from the draft before the note can remember it.
            onMouseDown={(event) => event.preventDefault()}
          />
        }
      >
        <StickyNoteIcon className="hidden @max-3xs/rakazo-header:block" />
        <span className="@max-3xs/rakazo-header:sr-only">
          <T context="noun, a private note to yourself">Note</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup
        align="end"
        width="md"
        aria-label={gt({ context: "noun, a private note to yourself" })`Note`}
        finalFocus={returnFocus}
      >
        {accountChecked ? (
          <div className="grid gap-2">
            <NoteText key={clears} visit={visit} describedBy={lifetimeId} />
            <div className="flex items-start justify-between gap-3">
              <p id={lifetimeId} className="text-muted-foreground text-xs">
                <T>
                  Only in this window. Reloading T3 deletes it. Signing out of Rakazo or losing
                  access can too.
                </T>
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  writeNote(visit, "");
                  setClears(clears + 1);
                }}
              >
                <T context="verb, empties the note">Clear</T>
              </Button>
            </div>
          </div>
        ) : (
          <p
            // As with the note, the next key must not land in the draft.
            ref={focusOnMount}
            tabIndex={-1}
            role="status"
            className="text-muted-foreground text-sm outline-none"
          >
            <T>Rakazo has to confirm your account first.</T>
          </p>
        )}
      </PopoverPopup>
    </Popover>
  );
}
