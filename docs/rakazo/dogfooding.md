# Develop the workspace in the workspace

[Current decision](../rakazo-roadmap.md#current-decision) · [Evidence](engineering-baseline.md) · [Authority](architecture-assessment.md)

## Start today

Choose a real, reversible job. Use the native pstack workflow on a Rakazo bot for a bounded investigation, a plan, a candidate or an independent reading of public evidence. Rakazo refuses the bot's plan until it has [loaded `poteto-mode`](../rakazo-roadmap.md#1-make-every-bot-use-poteto-mode). That does not show that the bot followed it. Use standard T3 and Devstack for cross-fork investigation, independent checks and recovery when the task tools cannot do the work.

1. **Choose the owner.** Confirm the Space, repository key, pinned base, bot, actual model and permitted tools. Inspect existing tasks, authorized PRs and native sessions for the same issue or branch. Do not open a second writer while an outcome is ambiguous.
2. **Begin with evidence.** Ask one answerable question, such as which server fact separates the last reply from the latest prompt. Give the bot the task-local evidence it is allowed to read. It cannot assume access to this roadmap in another checkout.
3. **Review the plan.** Confirm the paths, exact named checks and generation. Approve in the system doing the work. A plan can grant writes and checks separately. Stop and replan when the scope changes.
4. **Leave and return deliberately.** Keep a real review draft. Change projects, wait for a result, reconnect and return without opening every conversation. Compare the first visible state with the source. Follow the link to the decision, inspect evidence and explicitly approve, refuse, request revision or defer.
5. **Verify independently.** If the approved checks do not cover the change, use the Projects patch download. In a separate disposable copy of the recorded base, check and apply only that candidate and run focused tests in standard T3. Record base, candidate ID, generation, patch identity, check command and result together. A replacement invalidates the evidence. Never run arbitrary commands through a grant for another check.
6. **Close or pause.** The engineer accepts only after reviewing the current candidate. Keep the original checkout unchanged. Inspect the local branch before any separate publishing decision. On interruption leave one short note on the originating task. Resume from the latest authoritative record, even if it contradicts the note.

```text
Outcome and authorized links
Owner and executor / Space or environment / task and run
Last verified result / candidate or commit / evidence
Why work stopped / decision owner / what invalidates this note
Next action / exact place to resume
```

If the gateway is down, preserve the task and its draft. Reconnect or explicitly choose an available model for a later turn. If a T3 launch is ambiguous, inspect the target environment and the card before retrying. If access is revoked, remove inaccessible items and stop. Never copy restricted context into an ordinary chat to bypass a task boundary.

## Observed return

**Executed at the [baseline revisions](engineering-baseline.md#revision-ledger).** The test used an isolated T3 server, two newly initialized Git repositories, eight native Replay threads, and a simulated two-project Rakazo list in the same web client. Six native turns finished and two long turns appeared together under Working. The list contained a completed read-only answer, a review task, two active rows, an overlapping investigation, a failed check, a pending plan, an accepted task and maintenance across eight rows, with some roles overlapping. A second, separate trial used the real Projects routes for the two-task decision and reply cases.

The native threads and eight summary rows were separate fixtures. They did not establish a one-to-one session link. The seeded failure and acceptance were display inputs. No live CI failure or real acceptance was caused by the trial. The pending decision came from Projects. The native replay showcase finished, so it did not establish a persistent native approval.

| Intended activity                                  | Observed behavior                                                                                                                                                                                                                                            | Workaround and interruption cost                                                                     | Existing help and smallest experiment                                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Find the completed investigation while reviewing B | The same answer became New when A was unselected. It happened after both answers, including reconnect.                                                                                                                                                       | Open A and return to B. One unnecessary inspection and one return per occurrence.                    | Selected chat already detects the answer. Supply that fact with the summary.                                                      |
| Locate the decision across projects                | The first project showed the planted check failure under Needs you. The second project's plan was outside that list. A plan in the selected project did surface correctly.                                                                                   | At least one project switch to inspect the other project.                                            | Try R's existing Space task list before adding a cross-project endpoint. Label scope and stale counts.                            |
| Distinguish overlap from progress                  | The two similarly titled native investigations appeared in different sections, one done and one working. Expanding Working revealed the active title.                                                                                                        | One expansion and manual comparison. No second writer started.                                       | Use native groups and explicit links first. Show the exact common issue, branch or component before suggesting a relationship.    |
| Capture an unrelated thought during review         | An unsent native composer draft survived navigation and restarting T3 without the integration. The Rakazo Ask draft survived switching back during the same page lifetime. Selection returned to overview and the text cursor moved from offset six to zero. | Two navigation changes and manual reorientation. No text loss in those two observed paths.           | Restore authorized selection and cursor before adding a separate capture UI. Neither composer proved private independent capture. |
| Check an answer and a follow-up                    | During the new turn the older answer text remained visible under Planning.                                                                                                                                                                                   | Read state and text together to distinguish them.                                                    | Keep state primary. Test a previous-reply label only if users misidentify it.                                                     |
| Prove the server behavior                          | The trial needed standard T3, a disposable database, scripted output and a temporary transport. The standard Projects check image documents lint coverage, not this database suite.                                                                          | One independent verification environment. No estimate of normal engineering time from fixture setup. | Use the existing export and named checks. Record missing verification and the exact candidate before considering a new check.     |

**Executed scope comparison.** A temporary filter over the same eight rows counted only planted approval and failed-check states. With A answered, project scope included one of two attention items. With A awaiting plan approval, it included two of three. The Space-wide variant included both and then all three. Both variants excluded the ordinary answer. This measures coverage for a fixed authorized fixture. It does not validate permissions, the complete decision taxonomy or human speed. Try widening the existing filter before adding a Resume component.

**Limits.** The browser pass included native navigation, typing, task switching, offline and online events and the disabled integration. The synthetic workload demonstrated discoverability problems. It did not measure human speed, missed decisions, notification volume, first-run success, duplicate launches prevented or privacy across devices. We did not send private work to an existing bot or connect a live model account. The scripted Chief trial established the task path only. The first proposed ordinary engineering run is the R1 task.

## Return to Work

Compare two variants with the same authorized workload. Start with **A**. Keep native Working, pinned threads, groups where enabled, snooze, settle, Activity, the Projects rail and Needs you. Use a concise handoff in the task. **B** adds only a return link to the last authorized task and a Needs Me filter in existing navigation. Keep the selected item stable when events arrive. Recheck the request before offering an action. Offer a clear way to remove the filter. B is a proposed experiment.

Place one approval in a different project from the current review. Include a failed check, a completed investigation, two active workers, two related investigations, one deliberately unrelated similar title, an accepted change and maintenance. Combine roles across eight sessions and two repositories. Interrupt a draft with an unrelated idea. Keep a private reference list of expected actions, owners and evidence. Change the examples between variants and alternate order. Include stale network state and an intervention from another authorized person.

- **Decisions first.** A named request belongs to its decision owner. Show what is waiting, what would be allowed and where to answer. Reading is independent of resolution. Collapse duplicate notifications by source and request ID. A revoked request and a completed investigation must not appear as outstanding approval.
- **Resume next.** Show the last verified result and the next meaningful action with their source links. Keep progress quiet. Show working, review, blocked, another owner's work and deferred items on demand. Avoid focus changes, timeline jumps and selection reorder. Never let generated prose mask drift or a newer failed check.
- **Capture privately.** Start with an unsent local note outside the current composer. Do not use side chat, an issue or scratch execution as the default. Test discard, defer, combine, link and explicit promotion to research or implementation. Sharing needs a separate decision. Test account changes, reload, offline use and clearing the note. No tokens, branches, worktrees, CI or replacement of the original draft.
- **Avoid overlap.** Compare explicit task links, issue or PR, repository identity, base, branch, affected files and prior authorized evidence. Explain which matched. Prefer exact links over similarity. Let the user inspect, join when permitted, link, defer or proceed separately. File ownership is a hint. Never infer private work or automatically combine tasks.

Time starts when the workspace reappears. Stop only when the tester names the correct next action, owner and supporting evidence. Count wrong fast answers as errors. Time capture from interruption to returning to the unchanged draft. Count extra thread openings, context copies, application changes, missed decisions, duplicate investigations, stale labels, lost drafts, notification repeats and unplanned executions.

Use at least five paired trials for an initial directional decision. Aim for a paired median correct return under two minutes with fewer unnecessary openings, and capture within ten seconds. Stop on a missed approval, private disclosure, duplicate writer, lost draft, unintended run or stale green evidence. Keep A on a tie. If B wins, remove one element and retest to isolate the benefit. These thresholds guide a pilot, not a population claim.

## First Change

Use Rakazo's [facilitator guide](https://github.com/gibbonmi/rakazo/blob/cd93dd6fb710b533a96dd42e767bbe32650999f0/docs/first-change-test/README.md), prepared assists, practice repositories and acceptance verifier. Keep the original build, redesigned build and ordinary T3 comparison distinct from the return study. Five participants attempt all three conditions. Record first and later encounters separately. On the redesigned build both first encounters must result in unaided committed fixes, at least four of five sessions must do so, and no step may stall two distinct people for over sixty seconds. Use the verifier's acceptance definition. Do not substitute a screenshot, an agent saying done or a green check. The practice browser study cannot prove the experience on a personal repository or Electron.

## Record friction once

Keep this short record privately alongside the work. Record every forced exit, repeated search, copy, lost context, unrelated opening, agent coordination step, recovery or missing receipt. Use aliases. Never commit raw prompts, account identifiers, private notes or participant data.

```text
Revision pair / environment / task alias / variant
Intended action / expected result / observed behavior / source
Workaround / elapsed time or extra actions / evidence / limitations
Existing capability tried / smallest change / repeat count
Correct return and capture times / errors / decisions / draft intact
Did the engineering change work? What did building it teach us?
```

Weekly, group repeated interruptions by cause. Separate observations, existing evidence and design guesses. Select one product experiment and one maintenance question at most. Record upstream movement, actual human effort, runner consumption, redundant code and the next decision in a single digest. Escalate failures that block safety or acceptance immediately. Keep routine results quiet. Retire suggestions that existing defaults solve. Update the roadmap only when the decision changes.
