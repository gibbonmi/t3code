# Rakazo in T3 Code

**Updated 24 December 2026 · Next: update the running pair and use it for one real task**

A developer reviewing a change has an idea, a second agent asks for permission and CI fails in another repository. They capture the idea, finish the review and close the laptop. Tomorrow, opening T3 should tell them what still needs a decision, what someone else owns and exactly where to resume. They should be able to trust that answer without reopening every conversation.

This fork brings Rakazo’s persistent teammates into T3’s development environment. It has two product tests.

| Test               | What an engineer should be able to do                                                                                                                 | Evidence                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **First Change**   | Give an agent a scoped change, understand its permissions, review the diff and accept the result into a new branch unaided.                           | Observe five engineers new to delegation doing it with a local repository.                                        |
| **Return to Work** | Leave several tasks running, return after an interruption and identify the correct next action without losing an idea, a draft or a pending decision. | Compare native T3 organization with a small change to the existing rail. Time correct returns and count mistakes. |

### Where to start

- **Continuing work?** Read [Current decision](#current-decision), then [Next changes](#next-changes). Verify the checked-out refs before relying on any status here.
- **Planning work?** Use the [delivery sequence](#delivery-sequence) and [milestones](#milestones). The windows are estimates. Evidence determines when to move on.
- **Changing the interface?** Start with [existing designs](#existing-designs) and [attention and interruption](#attention-and-interruption).
- **Changing an integration?** Check [ownership](#ownership-and-recovery), the [architecture assessment](rakazo/architecture-assessment.md) and the [maintenance review](#maintenance-and-ci).
- **Running a study?** Use the [dogfooding guide](rakazo/dogfooding.md) and the [comparison protocol](#comparison-protocol).
- **Checking a claim?** The [engineering baseline](rakazo/engineering-baseline.md) is a snapshot of 21 December, before the first three changes. It holds the revisions, the R1 reproduction, CI measurements and upgrade rehearsals.

## Current decision

**Put the merged work into daily use, then bring both forks up to date.** As of 22 December 2026 the first three changes are merged, and Rakazo refuses a bot's plan until the bot has loaded `poteto-mode`. None of this has been proved in real use.

**First, since 23 December: do a whole task without opening Rakazo.** The maintainer does not want to open the Rakazo web app at all. [Next change 5](#5-do-a-whole-task-without-opening-rakazo) therefore goes before the return trial.

Keep Rakazo Projects responsible for a Projects change from request through branch creation. Keep T3 responsible for native coding sessions. Do not give both systems write access to the same working tree. Ordinary T3 must work with the integration switched off.

**Scope for the first release:** local development on desktop and web, one active Rakazo workspace at a time, ordinary T3 always available. The existing local Git Projects path stays on web and desktop. New shared functionality needs a decision for both mobile clients. Defer a marketplace, autonomous merges and new bot roles until the core workflow works. Keep Projects in Labs.

This roadmap lives on T3 fork main. The integration lives on `rakazo/desktop-0.1.17`, and `rakazo/desktop-0.1.16` stays as the rollback until the Rakazo page on the new branch has carried one real task. All Rakazo Projects work is on Rakazo main since [PR 52](https://github.com/gibbonmi/rakazo/pull/52).

## What works now

T3’s optional Rakazo client can import a repository, ask Chief, select a model, review, approve and accept.

- **R1 is done.** [Rakazo](https://github.com/gibbonmi/rakazo/pull/21) reports an optional `hasAnswer` fact beside the phase and sends no message text with it. [T3](https://github.com/gibbonmi/t3code/pull/2) reads it for rows, groups, counts and detail. Since 23 December T3 no longer infers an answer from the selected chat, because every supported server sends the fact. A server that omits it reads as unreadable, never as answered or new.
- **Rakazo main's `ci` passes.** Seventeen workflows inherited from upstream are off, because the fork has no secrets or no use for them. The mobile and desktop builds and releases are among them, because T3 is the frontend. The last ten went off on 23 December. Turn one back on with `gh workflow enable`. The dependency audit passes again since [PR 68](https://github.com/gibbonmi/rakazo/pull/68).
- **A project task refuses a model that cannot run.** Since [PR 70](https://github.com/gibbonmi/rakazo/pull/70), a task refuses a model that the person's connections do not offer, and an effort that the model does not support. Known flaw: an effort saved on a task that names no model of its own is stored, but no run reads it.
- **Desktop sign-in survives restarts without a keyring.** The local Vite relay saves one Rakazo session in T3’s server secret store. File permissions protect the token on disk. The desktop keeps a handle tied to the relay and Rakazo addresses. Sign in once after upgrading. Rakazo still expires the session after 30 days of inactivity.
- **Slow replies and refusals are easier to handle.** The task list stays current while one task doesn't answer. A refused approval, acceptance or plan save now says why. Editing a plan keeps the detail of every step, and a bot that repeats the same tool call is stopped. These are T3 PRs [15](https://github.com/gibbonmi/t3code/pull/15) to [17](https://github.com/gibbonmi/t3code/pull/17) and Rakazo PRs [54](https://github.com/gibbonmi/rakazo/pull/54) and [58](https://github.com/gibbonmi/rakazo/pull/58) to [61](https://github.com/gibbonmi/rakazo/pull/61).
- **The merged code is cleaned up.** [T3 PR 18](https://github.com/gibbonmi/t3code/pull/18) and Rakazo PRs [62](https://github.com/gibbonmi/rakazo/pull/62) and [63](https://github.com/gibbonmi/rakazo/pull/63) change no feature. [Issue 64](https://github.com/gibbonmi/rakazo/issues/64) lists what is left, to take along with later changes.
- **A task's conversation and its run controls are on the T3 page.** Since 23 December a person can read the open task's chat, send a follow-up, answer a bot's question, approve a revised plan, stop or retry a run, recover an interrupted task, rerun a check and undo an acceptance. These are T3 PRs [19](https://github.com/gibbonmi/t3code/pull/19) and [21](https://github.com/gibbonmi/t3code/pull/21). The relay passes these writes only for one named task in the named workspace. Since [T3 PR 23](https://github.com/gibbonmi/t3code/pull/23) an approval or an acceptance is not offered a second time, a failed run's error shows once, and a message and a task action wait for each other where Rakazo would mishandle both.
- **A late click is refused.** Since [Rakazo PR 74](https://github.com/gibbonmi/rakazo/pull/74) and [T3 PR 24](https://github.com/gibbonmi/t3code/pull/24), Stop, Start over and Undo tell Rakazo which run, task version and acceptance the person saw. Rakazo refuses the request when the task has moved on. Stop is always offered on a working task, and names the run only when the page knows it. A task stopped before it has a plan reads as stopped.
- **Rakazo reports the model that will run.** Since [Rakazo PR 75](https://github.com/gibbonmi/rakazo/pull/75) the run and the task detail use one function, so they cannot disagree. The report matched a real run in all 43 combinations measured. It was wrong in 13 before. A new read names the model a new task of each bot would use, or none. A model that could not be confirmed within 1.5 seconds is marked unconfirmed. The T3 page shows it since [T3 PR 26](https://github.com/gibbonmi/t3code/pull/26): the name Rakazo reports, marked when unconfirmed, and nothing the page worked out.
- **T3's models reach a Rakazo bot again.** The model gateway served no model while a provider set a harmless variable, and Haiku's tool calls were lost in most turns. T3 PRs [20](https://github.com/gibbonmi/t3code/pull/20) and [22](https://github.com/gibbonmi/t3code/pull/22) fix both. A probe of single tool calls then passed 16 of 16 on Haiku, Sonnet and Opus.
- **Drafts, retries and reviews are safer.** Both forks keep drafts and retries with the right account and project, withdraw a lost approval once work has moved on, and refuse to accept a change whose review is incomplete.

Most of these changes were tested with synthetic replies and disposable data. The two newest points were also walked in the packaged desktop app against a throwaway Rakazo, as [change 5](#5-do-a-whole-task-without-opening-rakazo) records. Nothing here has carried a real task on the live Rakazo.

## Next changes

### 1. Make every bot use poteto-mode

- **Done on 22 December.** `poteto-mode` is the pstack skill that routes engineering work through a playbook: understand, plan, make the smallest change, prove it. Both projects tell every bot to load it first. [PR 56](https://github.com/gibbonmi/rakazo/pull/56) adds a **Required skill for plans** setting that makes Rakazo refuse a bot's plan until the skill is loaded. The local service runs that build and both projects have the setting on.
- **Still open.** Watch one real task be refused and then succeed. The check shows that a bot received the skill. It cannot show that the bot followed it. An external agent CLI that hides where a step ends can still save a plan right after loading the skill. Outside project tasks, the plain Engineer bot has no such instruction.
- **Recovery.** Set the project's required skill to None. If the Cursor wording misleads the bot, port the skill into `pstack-rakazo`.

### 2. Run the merged builds

- **Done on 22 December.** The local Rakazo runs Rakazo main, after a backup. `t3-rakazo` on the maintainer's machine serves the Rakazo page from `rakazo/desktop-0.1.16` to the installed desktop app. New tasks in the `Rakazo` project start from that day's main.
- **Still open.** Use that page for one real task, which nobody has done yet. The page also needs the model gateway running and the T3 Code model connection added to the maintainer's Rakazo account, or Ask will not work. New bot tasks start from a pinned commit that does not follow later merges, so each project needs a manual step after every update. [PR 69](https://github.com/gibbonmi/rakazo/pull/69) makes that step one admin command, `space projects <spaceId> move-base`. The live Rakazo runs it since 23 December, and its first real use moved the `Rakazo` project to that day's main. Both `t3code` projects moved to `rakazo/desktop-0.1.17` on the same day. The command keeps a project's branch name, so that move was a direct edit of the two project rows.
- **Proof and recovery.** Repeat the [two-task case](rakazo/engineering-baseline.md#r1-reproduction) against the running pair, then one real Ask, approval and acceptance, and a desktop restart while signed in. Restore the previous checkout and its backup together. Never point the old build at a migrated database.

### 3. Bring both forks up to date

- **Done on 23 December.** T3 is on v0.1.17, published as `rakazo/desktop-0.1.17`. Rakazo main is on v0.41.0 since [PR 65](https://github.com/gibbonmi/rakazo/pull/65). The live Rakazo runs it too, since the same day. An independent review caught one feature clash that no test covered: upstream reopened the last chat before the fork could open Projects.
- **Page moved on 23 December.** The installed desktop app already ran v0.1.17. The checkout that `t3-rakazo` serves the Rakazo page from now sits on the `rakazo/desktop-0.1.17` commit, detached, because the branch itself is checked out in the integration worktree. The page answered the desktop app's origin check from there. Go back with `git switch rakazo/desktop-0.1.16` and a reinstall in that checkout.
- **Still open.** Nobody has used the page from the new branch in the desktop app.
- **Scope.** Follow the `upstream-sync` skill. The two forks can go separately, and neither is blocked by unpublished work.
- **Known trap.** Upstream's side chats migration redefines two `threads` constraints that the Projects migrations also changed. Git merges this cleanly, but the database would then reject new Projects tasks. The maintainer approved a fork migration that sorts last and allows both.
- **Proof and recovery.** Exercise a new Projects task and a side chat on a disposable copy of the migrated database. Roll back the whole pair and its state copy on any discrepancy. For R6, preparing both syncs took about an hour of agent time and three short messages from the maintainer.

### 4. Make the return trial fair, then run it with people

- **Evidence.** An independent review found that the scoring could name a winner even when every visit needed a hint.
- **Scope and proof.** Measure the decision independently of cursor position, give no hints, stop on a missed approval, and put the same merged fixes in both variants. Agent and browser runs can rehearse the kit but cannot pick a winner. Remove the experiment on a tie.
- **Done on 23 December.** The scoring kit follows those rules. A visit that needed a hint counts as a wrong return, a missed decision stops the whole trial, and a rehearsal never names a winner. The kit stays outside the repository, with the private study notes.
- **B is half built.** It restores the open task and the draft cursor, and it adds a private note. It has no **Needs me** filter and no **Resume** row. Its tip is archived at `refs/archive/2026-12-23/rakazo/return-trial-b`, on integration commit `46f63e8af`.
- **Next.** Run one practice pair with one person, to prove the kit before six people give their time. Both builds are checked out and start against the kit's stand-in Rakazo. Finish B before the six real pairs.
- **B's first full build was not safe for testers.** It added the filter and the row on 23 December, archived at `refs/archive/2026-12-23/rakazo/return-trial-b-full`. An independent review ran the filter's rule over the kit's scenarios: the plan that waits for approval is always in the other project, and the filter read only the open project, so it hid the one decision a tester must find. A workspace-wide filter also fails the kit's check that every task list is for one project, so the kit must change with it.
- **The trial now waits for change 5.** That change alters the page both variants are built on.

### 5. Do a whole task without opening Rakazo

- **Why.** The T3 page covers the simple path: import, ask, approve the first plan, read the diff and accept. Anything conversational or corrective still sends the person to Rakazo. A read of both codebases on 23 December found that the Rakazo route already exists for almost every gap, and that the development relay refuses most of them.
- **First, the task's conversation.** Read the chat of the open task, send a follow-up, answer a bot's question, and approve a revised plan when a change already exists. Today T3 shows "Waiting for input" without the question, and hides the bot's latest reply once a plan or a change exists.
- **Second, the run controls.** Stop, retry, recover an interrupted task, run or rerun checks, and undo an acceptance.
- **Later.** Edit a plan, comment on a line, a per-file diff, project settings such as the required skill, model connections, restarting a bot's computer, and sign-in from a standalone browser. Creating an account, creating a bot and adding an unlisted repository stay outside T3 for now.
- **Risk.** The relay refused free-text sends on purpose. It may pass a send or an answer only for the chat of one Projects task in the workspace the request names, never for a bot or group chat.
- **Built on 23 December.** The conversation and the run controls are merged, as [What works now](#what-works-now) lists.
- **Measured in a lab.** A throwaway Rakazo and the packaged T3 0.1.17 desktop app, driven as a person would, with the Rakazo web app never opened. On Sonnet a whole task reached an accepted branch in 2 of 2 walks, checked on disk. A follow-up, a revised plan and an answered question worked, and so did Stop, a rerun check and Undo. 1,815 requests went through the relay with no refusal.
- **Haiku finishes a task since [Rakazo PR 73](https://github.com/gibbonmi/rakazo/pull/73).** Before it, 3 of 3 walks stuck. The bot saved a plan and then asked "Approve plan v1?" as a question. Rakazo reports such a task as asking, so neither page offered the real approval, and the answer approved nothing. The instruction a bot reads after saving a plan now tells it to end its turn, and says that an answer or a message approves nothing. On that wording Haiku reached an accepted branch in 5 of 5 walks, and Sonnet in 2 of 2. This covers one small request. A model can still ask.
- **Both models finish on the merged code.** On 24 December, on Rakazo `9c21c5b2c3` and T3 `fdd7f192c2`, every walk the script handled correctly reached an accepted branch, checked on disk: Sonnet 3 and Haiku 4, each including one with no model picked. Three more runs failed on script faults and passed once the script was fixed. Four passes cannot rule out a rarer failure.
- **A plan can be approved while a question is open.** Since [Rakazo PR 76](https://github.com/gibbonmi/rakazo/pull/76) and [T3 PR 27](https://github.com/gibbonmi/t3code/pull/27), live since 24 December. Approving and answering are separate acts. The approval never answers the question, and the answer is what tells the bot to go on. While one of approve, answer and send is on its way, the page holds the other two, because an answer that overtakes the approval resumes the bot without write access. In the lab Sonnet finished in 1 of 1 and Haiku in 2 of 3.
- **The same T3 change fixed five rough edges a walk showed.** Progress shows 1.3 to 1.8 s after Approve, where it took 5.0 to 7.8 s. Bot messages render as Markdown. The default model's name is not cut off. The page's own go-ahead reads "You approved plan v1". The accepted branch shows as a branch name.
- **The bot is told who approved.** After an approval beside a question, Haiku doubted the approval in 2 of 3 walks and once stopped without editing. It read "saved as draft" and "approved, revised by" the bot as a conflict. Since [Rakazo PR 77](https://github.com/gibbonmi/rakazo/pull/77), live since 24 December, the line says the plan was saved as a draft by the bot and then approved by the user with the Approve button, and that saving it again withdraws the approval. Haiku then went on cleanly in 6 of 6 walks, and still revised an approved plan when asked. Six walks cannot prove a rate.
- **The page no longer says a bot stopped right after an approval.** Between the approval and the bot's first run Rakazo reports a stopped task, and the T3 page repeated that in 7 of 10 approvals. Since [T3 PR 28](https://github.com/gibbonmi/t3code/pull/28) it says "Starting" until Rakazo's chat shows the go-ahead arrived. After that a stopped task reads as stopped. There is no timer. A walk of the merged pair saw the false line in 0 of 17 runs, and a real Stop read as stopped in under a second.
- **Measured together on 24 December.** On Rakazo `302baa30c1` and T3 `7ccfd7cf2b`, 17 of 17 lab runs passed: six ordinary walks, seven with an approval beside a question, one with no model picked, the run controls and two conversations. This was a fast local connection, one small request and a small sample.
- **The default model stays shown.** With no model picked, the model button for a new task said "Loading…" for 5 to 8 seconds after an import, and again after Ask, Approve and Accept. The page opened a new notification stream after every action, and Rakazo starts each stream by announcing every kind of change. Since [T3 PR 29](https://github.com/gibbonmi/t3code/pull/29) the page keeps one stream per workspace and replaces it after 30 seconds of silence, on coming back online and on wake. In 12 lab walks on 24 December "Loading…" never appeared on the button, one walk used 1 stream where it used 5, and every change reached the page within 1.6 seconds without a click. This does not cover streams that live for hours or sleep and wake.
- **The page reconnects by itself.** When Rakazo restarted, the whole page read "Rakazo disconnected" until the window got focus or the person pressed Refresh. In the lab it did not recover in 46 seconds untouched. Since T3 PRs [30](https://github.com/gibbonmi/t3code/pull/30) and [31](https://github.com/gibbonmi/t3code/pull/31) the project, the task, the conversation and drafts stay on screen with "Rakazo disconnected. Trying again…", every button that sends is held, and the page retries with waits that stop growing at 16 to 32 seconds. Controls return only once the open task has been read again. On a real desktop page on 24 December the page was current 3.6 to 4.2 seconds after Rakazo was ready in three restarts, drafts survived, and an Approve interrupted by a restart ended as one approval after **Try again**. With the first schedule, which grew to five minutes, the page waited 203 seconds after a three-minute outage. The shorter cap is not yet measured on a real page. Crashes, sleep, network loss and a hung Rakazo are untested.
- **An old change cannot be accepted under a newer plan.** For about 0.3 seconds after a newer plan was approved, the older revision's Accept could be pressed, and Rakazo would have taken it. The page no longer offers it, and a failed Accept offers **Try again** only while the fresh read still offers that same acceptance. Rakazo itself still does not check the plan version when it accepts.
- **Known gaps, in progress.** None being built. Rough edges a walk named: "Trying again…" does not say that Refresh tries at once, held buttons are only slightly paler, and after an interrupted Approve the page shows both "Send it a message to go on" and **Try again**.
- **Known gaps, accepted for now.** Switching workspace in the middle of an approval can leave the page not waiting for it on return. "Starting" can stay if the go-ahead's reply never comes and every chat read also fails. A task left in the middle of its approval shows "Stopped" in its row until the next list read. While a workspace has uncaptured drift, the bot reads that its approval allows edits, yet a write is refused until the drift is captured. The bot's card can say "Waiting for input" while the bot works, when an older question was never answered. An answer request that never returns keeps Approve waiting until a reload. Rakazo saves a new task before it checks that a model can start, so a refused start leaves an empty task.
- **Checked and closed.** A bot's own question already tells the workspace within 100 ms, so "Needs you" updates without a refresh. Only a form from an outside tool server lacks the signal, and a task is offered no such tools.
- **A lesson about the model.** A first attempt worked out on the T3 page which model Rakazo would run. It failed review twice, each time on a new case, and was removed. The page shows what Rakazo reports and works nothing out.
- **Proof.** One real task from first message to accepted change, with a follow-up and an answered question, with the Rakazo web app closed. Neither mobile client has the Rakazo page, so this is web and desktop work.

## Open decisions

These belong to the maintainer. Both were decided on 23 December, and no new one is open.

1. Fix the two answer cases in [R3](#r3--share-work-without-duplicating-it) now, before any R3 automation, because the Projects screen can reach one of them today. The Stop case and the frozen writer are fixed.
2. The next T3 sync does not move the T3 integration onto T3 fork main. Each release keeps its own `rakazo/desktop-<version>` branch, so that the previous one stays as the rollback. Fork main keeps the docs.

The thirteen older prototype archives under `refs/archive/2026-12-22/` stay off the public fork. They are in a local bundle on the maintainer's machine.

## Delivery sequence

Day 1 is 21 December 2026 and day 90 is 20 March 2027. Treat dates as planning windows and advance when the evidence supports it. [Next changes](#next-changes) sets the order of work, so a milestone can start before its window. Run one product experiment at a time alongside at most one maintenance investigation.

| Window                                | Outcome                                                                                                                                    | Proof required before expanding                                                                                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Days 1–7 · R1 (done) · to 27 December | Establish an unmodified baseline, then fix confirmed gaps in unopened task state. Inventory both fork diffs and the existing designs.      | Selected and unopened tasks agree without opening every chat. Restart and authorization cases pass.                                                               |
| Days 8–21 · R2 · to 10 January        | Make startup and reconnection repeatable. Test Resume, Needs me and private capture against the native sidebar.                            | Another engineer resumes the right task in under two minutes without losing a draft or missing a decision. Ordinary T3 still works with the integration disabled. |
| Days 22–35 · R3 · to 24 January       | Connect sessions to outcomes. Add related-work suggestions, explicit handoff and overlap warnings.                                         | Two people can share a result while retaining one writer. Different outcomes with similar titles remain separate.                                                 |
| Days 36–50 · R4 · to 8 February       | Prove native T3 delegation using existing MCP first. Preserve the working Rakazo execution route.                                          | Timeout, retry, cancellation and restart leave one intended session and verifiable evidence. Approvals remain with the enforcing runtime.                         |
| Days 51–65 · R5 · to 23 February      | Give Chief, Engineer and Researcher distinct duties only where repeated use justifies them. Run pstack workflows inside existing sessions. | A real request moves from investigation to reviewed change without manual transcript copying. Adding a skill does not require another bot.                        |
| Days 66–78 · R6 · to 8 March          | Trial a read-only maintenance routine for upgrades and CI waste. Add preparation of isolated changes only after useful reports.            | It finds a real maintenance opportunity and demonstrates the cost or work avoided without weakening validation.                                                   |
| Days 79–90 · R7 · to 20 March         | Repeat the five-engineer first-change study, add an interrupted return, then test installation and recovery.                               | At least four of five finish unaided, no critical decisions disappear, and previously working first-change behavior survives. Keep Labs until validated.          |

The critical dependency is trustworthy task state. A faster interface that hides the wrong decision is a regression. The [CI baseline](rakazo/engineering-baseline.md#ci-evidence) recorded during R1 gives R6 a real comparison. Collect ideas throughout the trial without automatically scheduling them.

## Existing designs

Reuse these before adding anything. The baseline came from source inspection and the forks’ own descriptions, so recheck links after upgrades and record both SHAs before every trial.

| Existing work                                                                                                   | Preserve or test                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [First-change map](https://github.com/gibbonmi/rakazo/blob/main/docs/context/first-change.md)                   | One repository/task rail, task thread and review pane. Keep the empty repository-specific composer, permission strip, plan card in context, timeline, elapsed time and check output. Keep status readable without colour. Layout evidence includes AI screenshot judgments. Repeat with people. |
| [Rakazo Product](https://github.com/gibbonmi/rakazo/blob/main/PRODUCT.md)                                       | Activity replaces the regular list. Reuse this one-view-at-a-time idea. Preserve a visible pending question while the person continues working. Reconcile the stale Tasks status paragraph about acceptance and undo with observed behavior on each surface.                                    |
| [T3 threads](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.17/docs/user/thread-sidebar.md)         | Try Working, pinning, thread groups, project grouping, scratch threads, side chats, snooze and settle before building equivalents. Grouped threads stay in place. Snooze can wake early. Settlement can stop attached actions. Archive prevents scheduled messages. Test these differences.     |
| [T3 integration guide](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.17/docs/operations/rakazo.md) | Use import, Ask Chief, model selection, plan approval and acceptance. Open Rakazo for actions the panel lacks, including recovery and undo. Keep local checks distinct from remote CI. A bot's workspace status cannot stand in for a particular task.                                          |

A design note describes intent. A passing trial requires an observed result on named revisions. Screenshot judgments cannot establish newcomer success.

## Attention and interruption

Organize the workspace around the result the engineer wants. One outcome can include research, an implementation session, a second person's review and several CI attempts. Group sessions under that outcome and retain access to each original thread. A new event must not move the text being read, take keyboard focus or replace an unsent draft.

**Test two configurations before adding another permanent panel.** A uses the existing sidebar, Working, groups and task rail. B adds a temporary **Needs me** filter in the same rail and one **Resume** row. Keep the selected thread and its review pane stable. Use the smaller design if results tie.

| Situation                           | Proposed behavior                                                                                                                                    | Failure to test                                                                                                                                            |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I have another idea mid-review      | Capture one line, retain source and cursor, return immediately. Until implemented, use an unsent local note or draft.                                | No agent call, lost draft, branch or notification. Private until explicitly shared.                                                                        |
| I come back after a break           | Resume shows last verified change, next action and why progress stopped. Expand to the exact diff, failed check or pending question.                 | A stale summary cannot override live evidence. Show unavailable or last known when disconnected.                                                           |
| Several sessions finish             | Working stays quiet. Needs me groups decisions by outcome. Reading a row does not resolve an approval. Ordinary answers appear as available results. | A finished helper cannot mark the whole task complete. A snoozed urgent approval must remain discoverable.                                                 |
| Two ideas solve the same problem    | Before promotion, show authorized related tasks with a reason, such as the same issue or touched component. Offer link, join or keep separate.       | No automatic merge. Similar titles alone are weak evidence. Never reveal a private task's existence.                                                       |
| Two engineers work in the same repo | Show owner, current writer, reviewer, base revision and affected paths when known. Let a reviewer join read-only. Recheck ownership before dispatch. | Two simultaneous claims produce one writer for that task. Separate tasks with overlapping paths get a warning. A handoff invalidates stale write attempts. |
| Multiple checks fail together       | Group a suspected shared failure with links to every affected run. Show which revision each covers.                                                  | Never hide distinct failures, mark skipped checks successful, or reuse an old green result on a new patch.                                                 |
| Maintenance keeps interrupting      | Batch upgrade candidates and routine failures into a review window. Escalate blockers to the owner.                                                  | No badge for every upstream release. Preserve a direct path to inspect all activity.                                                                       |

### Example return after lunch

| In the rail  | What the person sees                                                                  |
| ------------ | ------------------------------------------------------------------------------------- |
| Resume       | R6 · You were checking the v0.1.17 sync. Next, open a side chat on the migrated copy. |
| Needs me · 2 | Approve the revised task-list plan · Review a teammate's check-filter change          |
| Working · 3  | Collapsed. Expand to see individual sessions and owners.                              |
| Later        | One private idea and a grouped maintenance digest.                                    |

These are example data. Render a compact filter in the existing interface. Keep counts scoped to the active workspace and identify items another teammate owns. Never show a private capture in a shared digest.

### Decide what earns an interruption

1. **Direct decision.** A specific person must answer, approve or resolve a blocker. Show that person the requested action, who is waiting, the consequence of waiting and a link to the enforcing surface. Show unresolved items on return even if their notification was read.
2. **Useful result.** An investigation finished or an answer arrived. Keep it available in the outcome. Promote it only if review was requested or a decision is due.
3. **Progress.** A helper started, a check retried or a worker is still running. Update the timeline in place. Avoid stealing focus, moving the selected row or generating a fresh unread badge for every step.
4. **Routine maintenance.** A release or potential cleanup belongs in the next digest unless it blocks active work. A person can always inspect the underlying events.

A decision can be both unread and resolved by a teammate. Recheck it before offering an action. If a person is already typing when another event arrives, preserve their draft and announce the change without moving keyboard focus. Test with keyboard-only navigation, both themes and a narrow window.

### From an idea to a shared outcome

A private capture needs only a line of text. Record its source locally when allowed. During triage, let the owner discard it, park it, attach it to authorized work or promote it to a scoped request. Show exactly what will become visible before sharing. Keep private context out of shared search results, prompts and reports.

A title match cannot authorize access, assign another engineer or close a task.

## Ownership and recovery

Use a shared outcome to connect work, starting with a simple link in each task. A cross-repo change can have two independently reviewable tasks. Each task has one execution owner. Parallel read-only research can proceed while the writer works. Add a separate persistence layer only after an experiment demonstrates what the existing systems cannot retain.

| Question                                    | Source of truth                                             | Integration responsibility                                                                               |
| ------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Who is Chief and what can the bot remember? | Rakazo bot, workspace and access rules                      | Display only authorized identities and context. Clear old workspace data on access changes.              |
| What did the person request?                | Rakazo project task and approved plan version               | Link related tasks and sessions. Preserve the original request on retries.                               |
| Who can write?                              | The selected executor and its permission system             | Bind work to an owner, revision and worktree. A plan approval cannot silently authorize another runtime. |
| What is running?                            | T3 for native sessions, Rakazo for its own runs             | Reconcile against the originating system after reconnect. Preserve the route back to the session.        |
| What changed?                               | Git and the exact candidate under review                    | Link the diff to its base and candidate. Re-evaluate after edits.                                        |
| What passed?                                | Local check evidence and the remote CI provider, separately | Show revision and scope. Unknown, skipped, interrupted and passed are distinct.                          |
| What needs me?                              | Current authorized tasks, decisions and ownership           | Derive a personal view. An LLM may explain a result but cannot declare a check passed or a grant valid.  |

### Two integration paths

**Model access.** The existing [integration guide](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.17/docs/operations/rakazo.md) describes an optional Claude gateway with tools disabled in the provider process. Rakazo manages tools and approvals. Keep this boundary intact. An available model does not imply a resumable coding session.

**Delegated execution.** [Rakazo’s T3 connector](https://github.com/gibbonmi/rakazo/blob/main/docs/self-host-integrations.md) can start T3 work in eligible chats. Projects excludes it. Its status read can cancel or remove queued work, so it cannot act as an observer. A native coding session should return an identifiable execution, current status, pending decisions and revision-specific evidence. Where a capability is missing, link to the native owner first and document the measured gap.

| Failure                       | Safe behavior to demonstrate                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Dispatch times out            | Look up the original request and session before retrying. If the result is ambiguous, pause for reconciliation.                                  |
| Either service restarts       | Re-read the outcome and linked session. Do not start a second writer. Mark unavailable data explicitly.                                          |
| A person edits the worktree   | Preserve the edit, surface drift and re-evaluate the plan and checks before acceptance.                                                          |
| A provider disappears         | Keep the selected model visible as unavailable. Ask before switching.                                                                            |
| Cancellation races completion | Show the executor’s confirmed result. Retain inspectable work and resolve any ambiguous state before reuse.                                      |
| A teammate takes over         | Transfer responsibility explicitly. Reject an action from the old writer after the transfer.                                                     |
| The integration breaks        | Restore the bundled frontend or disable the integration using the existing guide. Verify ordinary T3 projects and sessions are still accessible. |

## Milestones

The IDs below are stable references for tasks, PRs and pstack handoffs. Each milestone ends with a decision to proceed, revise or stop.

### R1 · Trust unopened task state

**Status:** done and merged in both forks. See [What works now](#what-works-now).

**Left to prove:** the two-task case against the running pair, as part of [running the merged builds](#2-run-the-merged-builds).

### R2 · Return without reconstructing the day

**Status:** startup, reconnection and draft fixes are merged. Prototypes that restore the open task and cursor, and a private unsent note, pass browser tests but stay unreleased. No person has tried them. They are the half-built B of [the return trial](#4-make-the-return-trial-fair-then-run-it-with-people).

First verify a clean startup, understandable connection errors and recovery. Compare existing T3 defaults with a temporary Resume row and Needs me filter. Test capture independently so one improvement cannot conceal another regression. The smallest useful change might be a better default or a clearer task label.

**Deliver:** a repeatable startup path and paired return trials. Keep the version that protects decisions and drafts with the fewest unnecessary thread opens. If neither is safe, fix the underlying state before adding more views.

### R3 · Share work without duplicating it

**Status:** a [manual check](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.17/docs/operations/rakazo.md#check-for-overlapping-work) is in the runbook. Match on the complete issue, PR or branch reference, because shortened numbers and bot names give false matches. Prove no duplicate writer before automating suggestions.

**Measured on 23 December against Rakazo main `3eb5afcc0`.** Two starts at the same instant gave one writer on all twelve paths tried, in 60 of 60 runs each. Four other paths gave one task two writers in every run:

- A person answers a waiting run while a helper's result run works. The Projects screen can do this today.
- A reaction does the same. Only the API sends a reaction for a task.
- A person presses Stop while the run is inside an edit. The edit saves its change after the next run is live.
- A writer process freezes past its 30 second lease. It wakes and writes its file after a second writer took over.

[PR 71](https://github.com/gibbonmi/rakazo/pull/71) closes the Stop case and the frozen writer since 23 December. A task's files now change only inside a database transaction that has checked and locked the writer's lease and, for an agent's edit, its run. Both cases gave no second writer after the fix. One gap remains: a machine suspended at the moment of the write, long enough to lose its database connection, could still write late. The live Rakazo runs the fix since the same day. [PR 72](https://github.com/gibbonmi/rakazo/pull/72) closes the two answer cases on Rakazo main since 23 December. A run of a task's chat is claimed only while no other run of that chat is leased or running. Both cases gave no second writer in 60 of 60 runs after the fix, and main's `ci` passed with the Postgres jobs. The live Rakazo runs this fix since 24 December. Bot and group chats keep their old behaviour, where an answered run can still run beside another.

Use a real cross-fork change. Let one engineer investigate the producer while a second reviews the consumer. Start with existing project links and thread groups. Show ownership before starting related work. Simultaneous claims on one task and overlapping paths on separate tasks require different treatment.

**Deliver:** a demonstrated handoff, one prevented duplicate and one similar task correctly left independent. If the app cannot establish the current writer, keep the join action read-only.

### R4 · Delegate one change end to end

**Status:** offline observation only. Keep the original run ID and show a missing run as unknown. Never resend to find out what happened. A T3 completion cannot fulfill a Projects grant.

Run the same small fixture through the working Rakazo path and a native T3 session, in separate clean worktrees. Compare time, permission prompts, manual context transfers and recovery. Ask Chief to prepare a change, inspect the plan, approve in the correct runtime, interrupt the connection, resume, review and accept on a new branch. Verify the original checkout remains intact.

**Deliver:** trace one request through one execution to one reviewed result. Demonstrate rejection of stale approval and recovery from an ambiguous dispatch. Keep native delegation optional if the existing route is better.

### R5 · Make pstack reusable

**Status:** [requiring `poteto-mode`](#1-make-every-bot-use-poteto-mode) covers the workflow part. No work on distinct duties for the three bots is recorded yet.

Give Chief responsibility for coordinating outcomes, Engineer for scoped implementation and Researcher for read-only investigations. Start by assigning existing bots or skills. Only introduce another persistent identity when its ongoing context, schedule, permissions or independence warrants it. A human retains product priority and acceptance decisions.

**Deliver:** use pstack for a real change without manually copying transcripts between tools. Show which checks actually ran, where the review happened and what the engineer decided. Keep the workflow usable when a skill or provider is unavailable.

### R6 · Have the workspace help maintain its forks

**Status:** a daily read-only sync report runs, and the CI baseline is recorded. Finish [the first sync](#3-bring-both-forks-up-to-date), then count active human minutes, repeated failures and deletable code.

**First digests, 23 December.** One digest for each fork led to three reversible changes. Their observed cost is still to measure.

- T3 skips the full run for a push to `main` that changes only docs. Eleven of the last twelve pushes were docs. The digest infers 52 to 59 job minutes saved for each one. Revert the commit on the first failure that a full run would have caught.
- T3 runs CI on pushes to the integration branch, which had none.
- Rakazo's `preview-build` is off for the next ten merged PRs. It built an image on 10 of 11 PRs and none was deployed. The digest infers about 11 job minutes saved for each PR.

Run a read-only maintenance review covering one upstream change and one source of CI waste. Ask whether upstream now provides a feature this fork maintains. Prefer deleting redundant custom code when behavior and upgrade tests agree. If a routine repeatedly produces empty or unactionable reports, reduce its frequency or retire it.

**Deliver:** one digest with a measured opportunity, a reversible experiment and its observed cost. Allow isolated change preparation only after the digest proves useful. Preserve human control of publishing, merging and releases.

### R7 · Decide whether to widen access

**Status:** not started. It also needs repeatable correct returns and evidence that upkeep fits one maintainer.

Run First Change with five engineers unfamiliar with this workflow. Observe setup, repository selection, plan comprehension, permissions, progress, review and acceptance without coaching. Run Return to Work separately. Include a service outage and a normal T3 session with the integration off.

**Deliver:** publish scrubbed results and a recommendation. Seek four of five unaided first changes, correct returns and no lost decisions or unauthorized access. Keep the pilot limited when evidence is incomplete. Re-test after correcting the largest observed failure.

## Dogfooding

Use the product to build the product. If you have to open another tool, repeat a prompt, rediscover a decision or repair a link, record the reason and finish the job through the safest available route. Group recurring problems in the weekly review. The [dogfooding guide](rakazo/dogfooding.md) has the full working routine, the observed baseline and the study rules.

### Comparison protocol

Use the same workload in A and B with different task names and reversed order for alternate testers. Use eight sessions spanning two repositories, one pending approval, one failed check, one ordinary answer, two active workers, two related investigations and a completed task. Add a private idea and one maintenance reminder. Ask the tester what needs their decision, who owns the related work and where to resume. Check their answer against a hidden list of expected decisions. Time ends only when the correct next action is identified.

Record at least five matched pairs for an initial directional result. Compare each person's paired times and errors. Keep the five-person onboarding test separate. Five pairs guide the next design choice. They cannot establish a general population effect.

| Measure            | Proposed decision rule                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Correct return     | Median under 120 seconds with fewer unnecessary thread opens than A. Count wrong returns even when fast.                      |
| Interruption cost  | Capture within 10 seconds, zero lost drafts and no unintended execution.                                                      |
| Decision integrity | No missed approvals, leaked private items, duplicate writers or stale green checks. Stop and fix any breach before expanding. |
| Collaboration      | Detect the planted overlap before a second writer starts. Keep the deliberately distinct task separate.                       |
| Complexity         | If A performs as well, keep A and improve defaults or onboarding. If B helps, ship only the part responsible.                 |

Record each trial with the [private friction record](rakazo/dogfooding.md#record-friction-once). Use aliases and keep raw observations outside the public repository.

## Maintenance and CI

Both forks already classify changes and cancel superseded PR runs. Inspect [Rakazo CI](https://github.com/gibbonmi/rakazo/blob/main/.github/workflows/ci.yml) and [T3 CI](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.17/.github/workflows/ci.yml) before adding another filter. Rakazo's changed-areas.sh and T3's ci-changes.cjs cover different dependency graphs. Keep each repo's own policy.

1. Start from the [CI baseline](rakazo/engineering-baseline.md#ci-evidence), which covers ten Rakazo PRs. A full T3 run costs about 65 job minutes and 9 minutes of waiting, measured on one run of the landed commits. No T3 pull request has run CI yet, so that cost is unknown. Sum job time for cost across every attempt and measure elapsed time separately. Mark missing data unknown.
2. Pick the largest evidenced waste. Examples include duplicate runs for one change, repeated setup or broad suites triggered by unrelated inputs. Check the dependency and required-check rules before suggesting a skip.
3. Replay a proposed rule against historical diffs and deliberately affected fixtures. Compare it with full validation in shadow mode on a bounded sample. Include unknown paths and classifier failures. Fall back to full validation on uncertainty. Preserve required checks and main/release coverage.
4. Ship one reversible change only if the avoided work is measurable. Compare like-for-like runner minutes per merged PR and time to first meaningful failure. Revert for any missed affected failure, lost required check or materially worse feedback.
5. Deliver one maintenance digest with cost, evidence, risk and the next decision. Group repeated symptoms but retain each run link. No automatic reruns, upstream merges or new issues per alert.

**Fork review each week.** Record upstream and fork revisions, custom edits outside integration directories, conflicts, upgrade time and code that upstream now replaces. Evaluate Rakazo fixes selectively and test a matching T3 frontend/backend pair in isolation. Confirm ordinary T3 works with integration disabled. Aim for under an hour of routine upkeep per week. If missed twice, prioritize removing a customization before expanding the feature set.

### Keep upgrades reversible

- Record the exact working T3 desktop, custom frontend, backend and Rakazo revisions. Keep a known-good pair available before testing an upgrade.
- Evaluate changes in an isolated checkout. Separate generally useful upstream fixes from integration-specific behavior. Prefer a supported extension point, then a small adapter, then a focused upstream contribution. Own a fork-specific implementation only when the gap is demonstrated.
- Rehearse import, Ask Chief, plan approval, one representative check, reconnection, branch acceptance and ordinary T3 fallback. Verify old and new clients where a shared contract changed. If persistent state changes, validate recovery on a disposable copy first.
- Summarize what changed, what failed, what can be removed and whether the time saved justifies the upgrade. Keep the working pair when evidence is insufficient.

## Risks and non-goals

**Non-goals** include a second task database, a cross-system scheduler, an automatic task merger, an always-on dashboard or a universal model proxy. Resist expanding the T3 panel into a second full Projects editor.

**Highest risk.** A lost response or a manual T3 turn can make one system believe a writer stopped while another is still running. Resolve ownership before retrying.

**Not yet the daily workspace.** Do not depend on it as the sole place to discover outstanding work. A decision can sit outside the current project, and a successful named check can cover only whitespace. After the sync, the highest-value investment is reaching the right evidence and original decision in one action, even after a failed run.

## Keeping the roadmap current

| Record                    | Proposed home                                                                       | When it changes                                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Purpose and product rules | Rakazo VISION.md and PRODUCT.md                                                     | When a decision becomes durable. Keep the existing first-change job.                                              |
| Cross-fork plan           | This file in gibbonmi/t3code at `docs/rakazo-roadmap.md`                            | When priorities, experiments or evidence change a decision. Keep one canonical plan. Related docs link here.      |
| Active outcome            | One Rakazo Projects task per scoped repository change                               | Assign an owner, a next action and an evidence link. Use a common outcome ID such as R1 across forks.             |
| Execution                 | One writer per change in a named worktree. Link T3 sessions and PRs from that task. | Sessions can be replaced. Preserve the outcome and links through retries.                                         |
| Private thought           | Personal capture note with source thread and optional project                       | Promote, link, defer or discard during triage. Capture alone creates no task, agent run, branch, issue or CI job. |
| Evidence                  | Test or PR in the owning repo. Keep raw personal study notes private.               | Link the exact revision and relevant result. Publish only scrubbed conclusions.                                   |

The T3 fork owns the cross-fork roadmap. Link it from the fork’s docs index and the Rakazo integration runbook. When the integration branch changes, update the pointers and recheck source links. Keep implementation details in code, tests and the appropriate runbook.

### pstack session routine

| Moment               | Action                                                                                                                                 | Leave behind                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Start                | Read Current decision, the active task and both repositories’ applicable instructions. Inspect the active checkouts and existing work. | One question this session will answer.                                          |
| Investigate          | Reproduce the symptom and compare with native behavior. Inspect relevant upstream work.                                                | An observation tied to a revision and a reason to change or stop.               |
| Plan                 | Choose the smallest reversible change. Review engineering risks and use design review for interaction changes.                         | Scope, writer, files, checks, approval and rollback.                            |
| Implement and verify | Use the approved execution path. Run focused checks, then the owning repository’s required checks. Test the interrupted path.          | Diff, actual check results, remaining unknowns and fallback.                    |
| Review               | Inspect the result independently. Use browser QA for visible behavior. Separate a local pass from remote CI.                           | A decision the author can act on.                                               |
| Pause                | Update the originating task while the evidence is fresh.                                                                               | One resumption note with the next action and blocker.                           |
| Weekly               | Compare observed results against the milestone. Choose one next product experiment and up to one maintenance investigation.            | Replace the current decision when it changes. Keep superseded decisions in Git. |

Leave the short [handoff note](rakazo/dogfooding.md#start-today) on the originating task when you pause.

### When to change this file

Update the current decision when the active experiment, its evidence or its stopping condition changes. Correct obsolete assumptions in place. Record daily activity on the task. Keep sensitive identifiers, credentials, raw study notes and private conversations out of source control.

**Review question:** What did this change remove from the list of things an engineer must remember, reopen, reconcile or maintain?
