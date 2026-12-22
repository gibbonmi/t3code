# Rakazo in T3 Code

An engineer should be able to leave during a change, return to the right decision, inspect the evidence and continue in the original workspace. The engineer sets priorities, grants permission and decides what to accept.

## Current decision

**Finish making every Rakazo bot on this project follow `poteto-mode`, then put the merged work into daily use and bring both forks up to date.** Bots on both projects are now told to use it, but nothing yet stops one from skipping it. As of 22 December 2026 the first three changes are merged. An answered Rakazo task says so in the list without being opened, T3 shows the same answer in rows and counts, and the `ci` workflow on Rakazo main passes again. None of it helps until the engineer runs it. [Start with the next changes](#next-changes).

Keep Rakazo Projects responsible for a Projects change from request through branch creation. Keep T3 responsible for native coding sessions. Link independently authorized work where it helps. Do not give both systems write access to the same working tree. Ordinary T3 must work with the integration switched off.

| Start here                                                                                                     | What it establishes                                                                                            |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [Engineering baseline](rakazo/engineering-baseline.md)                                                         | Snapshot of 21 December, before the first three changes: revisions, R1 reproduction, CI and upgrade rehearsals |
| [Architecture assessment](rakazo/architecture-assessment.md)                                                   | Who owns state and recovery, which upstream code to use, what to remove                                        |
| [Dogfooding](rakazo/dogfooding.md)                                                                             | How to work today, record interruptions and decide whether a return feature helps                              |
| [Integration runbook](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.16/docs/operations/rakazo.md) | Setup, fallback, recovering a saved Ask and the manual overlap check                                           |

This roadmap lives on T3 fork main. The integration lives on `rakazo/desktop-0.1.16`. All Rakazo Projects work is on Rakazo main since [PR 52](https://github.com/gibbonmi/rakazo/pull/52). Read both checkouts' instructions and verify the refs before acting. Keep daily evidence and decisions on the originating task.

## Two equal product tests

**First Change.** An engineer who knows Git but is new to delegation opens Projects, adds an authorized local repository, describes a change, understands the plan and its limits, watches progress, checks the diff and results, then accepts into a new local branch unaided. Preserve the [seven-step map](https://github.com/gibbonmi/rakazo/blob/cd93dd6fb710b533a96dd42e767bbe32650999f0/docs/context/first-change.md), persistent permissions strip, inline plan, timeline, review pane, redo and guarded undo. Keep Projects in Labs. Use the existing [five-person pilot and pass criteria](rakazo/dogfooding.md#first-change). Screenshot judgments cannot establish newcomer success.

**Return to Work.** After an interruption the engineer can name the last verified result, what changed, why work stopped, who owns it, what needs a decision and where to resume. Preserve the draft, selection and evidence. A useful answer can wait. A pending approval survives reading and dismissal. A running worker stays quiet. A missing or stale result stays visibly uncertain. Test [correct returns](rakazo/dogfooding.md#return-to-work) before building a new view.

## What works now

The Rakazo fork provides isolated changes, versioned permissions, check receipts, review, acceptance and recovery. T3 provides native agents, projects, threads, scheduling, navigation and remote execution. Its optional Rakazo client can import a repository, ask Chief, select a model, review, approve and accept. The Claude gateway supplies inference. A separate upstream Rakazo connector can start T3 work in eligible chats. Projects excludes that connector.

- **R1 is done.** [Rakazo](https://github.com/gibbonmi/rakazo/pull/21) reports an optional `hasAnswer` fact beside the phase and sends no message text with it. [T3](https://github.com/gibbonmi/t3code/pull/2) reads it for rows, groups, counts and detail. T3 still infers an answer from the selected chat when an older server omits the fact. Delete that fallback once no supported server omits it.
- **Rakazo main's `ci` passes.** The [Compose](https://github.com/gibbonmi/rakazo/pull/22) and [offline image](https://github.com/gibbonmi/rakazo/pull/23) fixes cleared the two repeated failures. Some workflows inherited from upstream still fail because the fork has no secrets for them, so main can still look red.
- **Drafts, retries and reviews are safer.** Later fixes in both forks keep drafts and retries with the right account and project, withdraw a lost approval once work has moved on, and refuse to accept a change whose review is incomplete.

These changes were tested with synthetic replies and disposable data. They have not been proved on a live server or in the packaged desktop app.

Use Rakazo bots for real bounded work, and check that each task [loaded `poteto-mode`](#1-make-every-bot-use-poteto-mode). Use standard T3 with Devstack for independent proof, unsupported checks and recovery. A bot's workflow cannot extend its tool grants. Treat a switch to T3 as evidence about the product.

## Next changes

### 1. Make every bot use poteto-mode

- **Problem and evidence.** `poteto-mode` is the pstack skill that routes engineering work through a playbook: understand, plan, make the smallest change, prove it. On 22 December the bot working on this project had neither the skill nor instructions to use it. The `/pstack-mode` command in the Rakazo repository reaches Claude Code only.
- **Done on 22 December.** Work moved to the maintainer's own Space, which already has Cursor's `cursor/plugins#pstack`. The separate test account is retired. Both projects there carry a preference to load `poteto-mode` with `skill_read` first and follow the matching playbook. Every bot in a development task sees project preferences, including bots added later. Chief also has Engineer-pstack's activation and Rakazo translation instructions. In two test tasks on the Rakazo project, Rakazo's tool history shows Chief loading the skill and then a playbook, before it saved a plan in the task that needed one.
- **Still open.** This is an instruction, not a guarantee. Rakazo must refuse a saved plan until the bot has loaded `poteto-mode` in that task. Projects that do not require it must keep working, and the refusal must tell the bot what to load. Outside project tasks, the plain Engineer bot has no such instruction. The `t3code` project has the preference but no test task yet.
- **Proof and recovery.** A plan saved without the skill must fail and the same plan must succeed after loading it. The refusal reaches the engineer only when the local service runs a build that includes it. Undo by removing the preferences and instructions, and by reverting the code change separately. If the Cursor wording misleads the bot, port the skill into `pstack-rakazo`.

### 2. Run the merged builds

- **Done on 22 December.** The engineer's local Rakazo was 67 commits behind. It now runs Rakazo main, after a backup and with no database change. The Projects rail search and grouping are [merged](https://github.com/gibbonmi/rakazo/pull/51).
- **Still open.** New Rakazo tasks now start from Rakazo main, but from a pinned commit that does not follow later merges. Nothing in the app moves it, so it needs a manual step after each update. The `t3code` project is still pinned to an older commit of `rakazo/desktop-0.1.16`. Existing tasks keep their own base. The local T3 launcher starts only from `rakazo/desktop-0.1.16`.
- **Scope and dependency.** Update the T3 build to the published branch. T3's Rakazo page also needs the model gateway running and the T3 Code model connection added to the maintainer's Rakazo account, or Ask will not work.
- **Proof and recovery.** Repeat the [two-task case](rakazo/engineering-baseline.md#r1-reproduction) against the running pair, then one real Ask, approval and acceptance, and a desktop restart while signed in. Restore the previous checkout and its backup together. Never point the old build at a migrated database.

### 3. Bring both forks up to date

- **Problem and evidence.** Rakazo is based on v0.32.0 with v0.40.0 due. T3 is based on v0.1.16 with v0.1.17 due. The 22 December report found 53 conflicting files for Rakazo, 31 of them touched only by the fork's own backports, and 13 for T3, 11 of them translation catalogs.
- **Scope and dependency.** Follow the `upstream-sync` skill. The two forks can go separately. T3's unpublished sign-in commits have [landed](https://github.com/gibbonmi/t3code/pull/13), which clears its blocker. Publishing the [pstack command](https://github.com/gibbonmi/rakazo/pull/46) cleared Rakazo's unpushed commit, so neither fork is blocked by unpublished work.
- **Known trap.** Upstream's side chats migration redefines two `threads` constraints that the Projects migrations also changed. Git merges this cleanly, but the database would then reject new Projects tasks. The maintainer approved the fix on 22 December: a fork migration that sorts last and allows both.
- **Proof and recovery.** Exercise a new Projects task and a side chat on a disposable copy of the migrated database. Roll back the whole pair and its state copy on any discrepancy. Record active human time, because the upkeep limit in R6 cannot be judged without it.

### 4. Make the return trial fair, then run it with people

- **Problem and evidence.** R2 prototypes that restore the open task and cursor, and a private note, pass browser tests but remain unreleased. No person has tried them. An independent review found that the scoring could name a winner even when every visit needed a hint. It also favoured the restoring build by requiring the old task to be reopened first.
- **Scope and dependency.** Follow [Return to Work](rakazo/dogfooding.md#return-to-work). Measure the decision independently of cursor position, give no hints, stop on a missed approval, and put the same merged fixes in both variants.
- **Proof and recovery.** At least five paired trials with people. Agent and browser runs can rehearse the kit but cannot pick a winner. Remove the experiment on a tie.

## Open decisions

These belong to the maintainer. Nothing here is approved yet.

1. Turn off the inherited Rakazo workflows that cannot pass on the fork, or leave them failing.
2. Choose whether the v0.1.17 sync moves the T3 integration onto T3 fork main, so that both forks have one long-lived branch.

## Decisions beyond the next changes

| Outcome                         | Dependency and decision rule                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R2 · Resume work in place       | Prototypes exist and are private. Decide after [the trial](#4-make-the-return-trial-fair-then-run-it-with-people). Compare existing navigation with restored selection and cursor, then a small Resume link and Needs Me filter. Ship only a measured advantage over defaults.                                                                                                        |
| R2 · Catch an unrelated thought | A private, unsent local note is prototyped. No model, branch, worktree, issue, notification or sync on capture. Keep it only if capture and privacy meet the trial criteria.                                                                                                                                                                                                          |
| R3 · Prevent overlapping work   | A [manual check](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.16/docs/operations/rakazo.md#check-for-overlapping-work) is in the runbook. Match on the complete issue, PR or branch reference, because shortened numbers and bot names give false matches. A stale or private match must reveal nothing. Prove no duplicate writer before adding automatic suggestions. |
| R4 · Link a native session      | Offline observation only so far. The existing connector's status read can cancel or remove queued work, so it cannot be the observer. Keep the original run ID and show a missing run as unknown. Never resend to find out what happened. Test against a real authorized thread before trying a disposable launch. A T3 completion cannot fulfill a Projects grant.                   |
| R6 · Sustain both forks         | A daily read-only sync report runs now. Finish [the first sync](#3-bring-both-forks-up-to-date), then count active human minutes, repeated failures and deletable code. Reduce ownership if routine work repeatedly exceeds an hour a week.                                                                                                                                           |
| R7 · Widen access               | Not started. Require the First Change pilot, repeatable correct returns, verified authorization and recovery, and evidence that upkeep fits one maintainer. Respect client parity on every change. The existing local Git Projects path is web and desktop only. New shared functionality needs a decision for both mobile clients too.                                               |

**Non-goals** include a second task database, a cross-system scheduler, an automatic task merger, an always-on dashboard or a universal model proxy. Resist expanding the T3 panel into a second full Projects editor. Keep native review and recovery one authorized link away. Replace the optional adapter only when supported upstream behavior covers its cases.

**Highest risk.** A lost response or a manual T3 turn can make one system believe a writer stopped while another is still running. Resolve ownership before retrying. **Highest-value product question.** Can the engineer make the right decision after lunch without opening unrelated threads? The number of visible activities is a poor measure of that result.

## What keeps this from being the daily workspace?

Use it for scoped engineering once the merged builds are running. Do not depend on it yet as the sole place to discover outstanding work. A decision can sit outside the current project, and a successful named check can cover only whitespace. The biggest maintenance risk is repeatedly reconciling changes across Rakazo internals. The highest-value investment after the sync is reaching the right evidence and original decision in one action, even after a failed run. A new orchestration protocol would leave all of these problems intact.
