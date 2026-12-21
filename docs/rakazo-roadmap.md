# Rakazo in T3 Code — Engineering workspace roadmap

**Maintainer draft · 21 December 2026 · Next experiment: R1, unopened task answers**

A developer reviewing a change has an idea, a second agent asks for permission and CI fails in another repository. They capture the idea, finish the review and close the laptop. Tomorrow, opening T3 should tell them what still needs a decision, what someone else owns and exactly where to resume. They should be able to trust that answer without reopening every conversation.

This fork brings Rakazo’s persistent teammates into T3’s development environment. It has two product tests.

| Test               | What an engineer should be able to do                                                                                                                 | Evidence                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **First Change**   | Give an agent a scoped change, understand its permissions, review the diff and accept the result into a new branch unaided.                           | Observe five engineers new to delegation doing it with a local repository.                                        |
| **Return to Work** | Leave several tasks running, return after an interruption and identify the correct next action without losing an idea, a draft or a pending decision. | Compare native T3 organization with a small change to the existing rail. Time correct returns and count mistakes. |

### Where to start

- **Continuing work in pstack?** Read [Current decision](#current-decision), then [First experiment](#first-experiment). Confirm the checked-out refs before relying on the baseline.
- **Planning work?** Use the [delivery sequence](#delivery-sequence) and [milestones](#milestones). The windows are estimates. Evidence determines when to move on.
- **Changing the interface?** Start with [existing designs](#existing-designs) and [attention and interruption](#attention-and-interruption).
- **Changing an integration?** Check [ownership](#ownership-and-recovery) and the [maintenance review](#maintenance-and-ci).
- **Running a study?** Use [dogfooding](#dogfooding) and the [comparison protocol](#comparison-protocol).

## Current decision

| Outcome               | Evidence at the baseline                                                                                                                                                     | Decision                                                            | What would change it                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| R1 · Unopened answers | The T3 panel uses reply state to refine a selected task still labelled New. The integration guide warns that unopened tasks may stay New. No runtime trial is recorded here. | Reproduce on the current integration branch before changing the UI. | If the list is already correct, record the revisions, retire the fix and use R2 to test interrupted return. |

**Next action:** With two tasks open, ask Chief a read-only question in A and select B before the reply. Compare A’s row before and after opening it. Save the observation in the R1 task.

**Scope for the first release:** local development on desktop and web, one active Rakazo workspace at a time, ordinary T3 always available. Defer mobile parity, a marketplace, autonomous merges and new bot roles until the core workflow works. Preserve the existing Labs boundary for Projects.

## Delivery sequence

Treat dates as planning windows. Advance when the evidence supports it. Run one product experiment at a time alongside at most one maintenance investigation.

| Window          | Outcome                                                                                                                                    | Proof required before expanding                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Days 1–7 · R1   | Establish an unmodified baseline, then fix confirmed gaps in unopened task state. Inventory both fork diffs and the existing designs.      | Selected and unopened tasks agree without opening every chat. Restart and authorization cases pass.                                                               |
| Days 8–21 · R2  | Make startup and reconnection repeatable. Test Resume, Needs me and private capture against the native sidebar.                            | Another engineer resumes the right task in under two minutes without losing a draft or missing a decision. Ordinary T3 still works with the integration disabled. |
| Days 22–35 · R3 | Connect sessions to outcomes. Add related-work suggestions, explicit handoff and overlap warnings.                                         | Two people can share a result while retaining one writer. Different outcomes with similar titles remain separate.                                                 |
| Days 36–50 · R4 | Prove native T3 delegation using existing MCP first. Preserve the working Rakazo execution route.                                          | Timeout, retry, cancellation and restart leave one intended session and verifiable evidence. Approvals remain with the enforcing runtime.                         |
| Days 51–65 · R5 | Give Chief, Engineer and Researcher distinct duties only where repeated use justifies them. Run pstack workflows inside existing sessions. | A real request moves from investigation to reviewed change without manual transcript copying. Adding a skill does not require another bot.                        |
| Days 66–78 · R6 | Trial a read-only maintenance routine for upgrades and CI waste. Add preparation of isolated changes only after useful reports.            | It finds a real maintenance opportunity and demonstrates the cost or work avoided without weakening validation.                                                   |
| Days 79–90 · R7 | Repeat the five-engineer first-change study, add an interrupted return, then test installation and recovery.                               | At least four of five finish unaided, no critical decisions disappear, and previously working first-change behavior survives. Keep Labs until validated.          |

The critical dependency is trustworthy task state. A faster interface that hides the wrong decision is a regression. Record the maintenance baseline during R1 so R6 has a real comparison. Collect ideas throughout the trial without automatically scheduling them.

## Existing designs

Source inspection, not a runtime audit. Baseline is [Rakazo main at cd93dd6](https://github.com/gibbonmi/rakazo/tree/cd93dd6fb710b533a96dd42e767bbe32650999f0) and [T3 rakazo/desktop-0.1.16](https://github.com/gibbonmi/t3code/tree/rakazo/desktop-0.1.16) against its matching -base branch. Record the actual two SHAs before every trial.

| Existing work                                                                                                                   | Preserve or test                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [First-change map](https://github.com/gibbonmi/rakazo/blob/main/docs/context/first-change.md)                                   | One repository/task rail, task thread and review pane. Keep the empty repository-specific composer, permission strip, plan card in context, timeline, elapsed time and check output. Keep status readable without colour. Layout evidence includes AI screenshot judgments. Repeat with people. |
| [Rakazo Product](https://github.com/gibbonmi/rakazo/blob/main/PRODUCT.md)                                                       | Activity replaces the regular list. Reuse this one-view-at-a-time idea. Preserve a visible pending question while the person continues working. Reconcile the stale Tasks status paragraph about acceptance and undo with observed behavior on each surface.                                    |
| [T3 threads](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.16/docs/user/thread-sidebar.md)                         | Try Working, pinning, thread groups, project grouping, scratch threads, side chats, snooze and settle before building equivalents. Grouped threads stay in place. Snooze can wake early. Settlement can stop attached actions. Archive prevents scheduled messages. Test these differences.     |
| [T3 integration guide](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.16/docs/operations/rakazo.md)                 | Use import, Ask Chief, model selection, plan approval and acceptance. Open Rakazo for actions the panel lacks, including recovery and undo. Keep local checks distinct from remote CI. A bot's workspace status cannot stand in for a particular task.                                          |
| [Projects overview branch](https://github.com/gibbonmi/rakazo/compare/main...projects/overview-at-scale)                        | Inspect the three commits separately before implementing R1. The inspected diff changed backend and model behavior. It does not establish a completed overview UI. Reuse compatible work selectively.                                                                                           |
| [Upstream backports branch](https://github.com/gibbonmi/rakazo/tree/tools/upstream-backports/.agents/skills/upstream-backports) | Assess the existing selective-backport tooling in isolation. It was off main at inspection. Check current drift, fixtures and behavior before adopting it.                                                                                                                                      |

The baseline combines code inspection and the forks’ own descriptions. Recheck branch links after upgrades. A design note describes intent. A passing trial requires an observed result on named revisions.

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

| In the rail  | What the person sees                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------- |
| Resume       | R1 · You were checking whether the task list survives reconnect. Next, replay the missed reply. |
| Needs me · 2 | Approve the revised task-list plan · Review a teammate's check-filter change                    |
| Working · 3  | Collapsed. Expand to see individual sessions and owners.                                        |
| Later        | One private idea and a grouped maintenance digest.                                              |

These are example data. Render a compact filter in the existing interface. Keep counts scoped to the active workspace and identify items another teammate owns. Never show a private capture in a shared digest.

### Decide what earns an interruption

1. **Direct decision.** A specific person must answer, approve or resolve a blocker. Show that person the requested action, who is waiting, the consequence of waiting and a link to the enforcing surface. Show unresolved items on return even if their notification was read.
2. **Useful result.** An investigation finished or an answer arrived. Keep it available in the outcome. Promote it only if review was requested or a decision is due.
3. **Progress.** A helper started, a check retried or a worker is still running. Update the timeline in place. Avoid stealing focus, moving the selected row or generating a fresh unread badge for every step.
4. **Routine maintenance.** A release or potential cleanup belongs in the next digest unless it blocks active work. A person can always inspect the underlying events.

A decision can be both unread and resolved by a teammate. Recheck it before offering an action. If a person is already typing when another event arrives, preserve their draft and announce the change without moving keyboard focus. Test with keyboard-only navigation, both themes and a narrow window.

### From an idea to a shared outcome

A private capture needs only a line of text. Record its source locally when allowed. During triage, let the owner discard it, park it, attach it to authorized work or promote it to a scoped request. Show exactly what will become visible before sharing. Keep private context out of shared search results, prompts and reports.

For example, “skip redundant browser runs” and “reduce CI for docs changes” may concern the same workflow. Show the matched workflow and the current owner. A person may join the existing investigation, link related work or keep the requests separate. A title match cannot authorize access, assign another engineer or close a task.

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

**Model access.** The existing [integration guide](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.16/docs/operations/rakazo.md) describes an optional Claude gateway with tools disabled in the provider process. Rakazo manages tools and approvals. Keep this boundary intact. An available model does not imply a resumable coding session.

**Delegated execution.** Evaluate [Rakazo’s T3 connector](https://github.com/gibbonmi/rakazo/blob/main/docs/self-host-integrations.md) with a supervised test environment. Determine which operations the connector actually supports. A native coding session should return an identifiable execution, current status, pending decisions and revision-specific evidence. Where a capability is missing, link to the native owner first and document the measured gap.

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

Compare the [T3 panel](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.16/apps/web/src/components/RakazoHome.tsx) with the [Rakazo task phase calculation](https://github.com/gibbonmi/rakazo/blob/main/packages/adapters/src/dev-workspace/workspace-task-phase.ts). Separate the presence of an answer from whether the user has read it. Reuse the authorized task list when possible. If a contract change is essential, verify the old T3 client against the new producer before enabling the consumer.

**Deliver:** a two-task reproduction, an observed before/after comparison and a bounded network trace. Use the [R1 fixtures](#first-experiment). Stop if the problem is already resolved.

### R2 · Return without reconstructing the day

First verify a clean startup, understandable connection errors and recovery. Compare existing T3 defaults with a temporary Resume row and Needs me filter. Test capture independently so one improvement cannot conceal another regression. The smallest useful change might be a better default or a clearer task label.

**Deliver:** a repeatable startup path and paired return trials. Keep the version that protects decisions and drafts with the fewest unnecessary thread opens. If neither is safe, fix the underlying state before adding more views.

### R3 · Share work without duplicating it

Use a real cross-fork change. Let one engineer investigate the producer while a second reviews the consumer. Start with existing project links and thread groups. Show ownership before starting related work. Simultaneous claims on one task and overlapping paths on separate tasks require different treatment.

**Deliver:** a demonstrated handoff, one prevented duplicate and one similar task correctly left independent. Record what a third person without access can observe. If the app cannot establish the current writer, keep the join action read-only.

### R4 · Delegate one change end to end

Run the same small fixture through the working Rakazo path and a native T3 session, in separate clean worktrees. Compare time, permission prompts, manual context transfers and recovery. Ask Chief to prepare a change, inspect the plan, approve in the correct runtime, interrupt the connection, resume, review and accept on a new branch. Verify the original checkout remains intact.

**Deliver:** trace one request through one execution to one reviewed result. Demonstrate rejection of stale approval and recovery from an ambiguous dispatch. Keep native delegation optional if the existing route is better.

### R5 · Make pstack reusable

Give Chief responsibility for coordinating outcomes, Engineer for scoped implementation and Researcher for read-only investigations. Start by assigning existing bots or skills. Only introduce another persistent identity when its ongoing context, schedule, permissions or independence warrants it. A human retains product priority and acceptance decisions.

**Deliver:** use pstack for a real change without manually copying transcripts between tools. Show which checks actually ran, where the review happened and what the engineer decided. Keep the workflow usable when a skill or provider is unavailable.

### R6 · Have the workspace help maintain its forks

Run a read-only maintenance review covering one upstream change and one source of CI waste. Ask whether upstream now provides a feature this fork maintains. Prefer deleting redundant custom code when behavior and upgrade tests agree. If a routine repeatedly produces empty or unactionable reports, reduce its frequency or retire it.

**Deliver:** one digest with a measured opportunity, a reversible experiment and its observed cost. Allow isolated change preparation only after the digest proves useful. Preserve human control of publishing, merging and releases.

### R7 · Decide whether to widen access

Run First Change with five engineers unfamiliar with this workflow. Observe setup, repository selection, plan comprehension, permissions, progress, review and acceptance without coaching. Run Return to Work separately. Include a service outage and a normal T3 session with the integration off.

**Deliver:** publish scrubbed results and a recommendation. Seek four of five unaided first changes, correct returns and no lost decisions or unauthorized access. Keep the pilot limited when evidence is incomplete. Re-test after correcting the largest observed failure.

## Dogfooding

Use the product to build the product. If you have to open another tool, repeat a prompt, rediscover a decision or repair a link, record the reason and finish the job through the safest available route. Group recurring problems in the weekly review.

### First experiment

Use the installed pstack skill names. Begin with investigation, then engineering review. If installed, use `/investigate` and `/plan-eng-review`. Do not launch every role for a small change.

```text
R1 — Know when Chief has answered without opening the task.

Read docs/rakazo-roadmap.md in T3, both repos' AGENTS.md files, the
Rakazo first-change and Projects maps, and T3 docs/operations/rakazo.md.
Record the exact checkouts, including any uncommitted changes. Compare
Rakazo main with projects/overview-at-scale without switching my checkout.
Use a disposable authorized repo, a test account and two tasks.

Ask Chief for a read-only explanation in task A. Switch to B before A
completes. Record the list, server response and selected-task result before
and after selecting A. Repeat with a later user message and after reconnect.
If the bug is absent, record the versions and stop the proposed fix.

Trace taskPhase and readThreadTurns in Rakazo and the selected-chat logic
in T3. Determine whether an existing authorized summary can answer this
without opening every chat. Propose the smallest change, files, tests,
permissions and rollback. Keep unread status separate from answered.
Use the existing approval step before edits. Keep one writer per task.
If two repos must change, deliver the compatible producer first and test
the old client before consuming the new field. Link both under R1.

Return the reproduction, proposed test that fails before the fix, and
one next decision. Never infer a pass from an idle agent or missing data.
```

**Investigate first.** The [server phase function](https://github.com/gibbonmi/rakazo/blob/main/packages/adapters/src/dev-workspace/workspace-task-phase.ts) can fall through to new. The panel documents an additional check against selected chat history. That explains a possible inconsistency. It does not prove a specific fix.

| R1 fixture                                         | Expected observation                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| A answered without a plan or patch, B selected     | A shows an available answer and may still be unread. Merely viewing A does not change the answer state. |
| Later user message, question, plan or active run   | An old answer cannot mask a newer request, approval or running state.                                   |
| New candidate after a passing check                | The replacement carries no stale pass. Remote CI remains unknown when unavailable.                      |
| Disconnect, duplicate signal, reconnect            | Refresh from the authoritative summary. No duplicate work, false success or ghost decision.             |
| Workspace switch, access revoked, delayed response | Clear unauthorized data and ignore late responses. No cross-workspace count or excerpt.                 |
| Many unopened tasks                                | Inspect network requests. No chat history fetch per row. Verify bounded reads and pagination.           |

### First five working days

1. **Measure the existing product.** Put the two forks in a single visible group where supported. Pin only the current work. Use the native Working section. Capture exact revisions and a private screen recording or notes. Run the R1 prompt.
2. **Use it to improve itself.** Review the plan, approve a scoped change in a disposable worktree, inspect the diff and run focused checks. Run the repo-required checks before submission. Exercise the native fallback if the integration blocks progress. Record every forced context switch.
3. **Interrupt on purpose.** While reviewing R1, capture an unrelated idea, start a read-only investigation and leave a pending decision. Close and reopen the app. Time the return. Repeat after an overnight break.
4. **Introduce overlap.** Ask a consenting second tester to propose the same improvement from the other fork, then try a similar but distinct change. If alone, use two isolated test identities and label it simulated. Record missed duplicates and false matches. Test a handoff and revoked access.
5. **Use pstack review, QA and retrospective.** Review the diff independently, exercise the UI, compare before and after, and record one decision. Keep, revise or drop the extra UI. Promote one next outcome. Leave everything else parked.

Use ordinary T3 or Rakazo as the recovery route. A broken experimental workspace must never prevent repair of that workspace.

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

Use this private trial record for each variant. Use aliases and keep raw observations outside the public repository.

```text
Pair / variant / tester alias /
T3 revision / Rakazo revision / enabled settings /
Expected decisions and intended next action /
Observed first action / seconds to correct return / extra threads opened /
Capture seconds / lost draft / unintended run /
Missed decision / duplicate writer / private exposure / stale check /
Overlap detected / distinct task kept separate /
Fallback used and why / evidence / keep, revise or drop /
```

## Maintenance and CI

Both forks already classify changes and cancel superseded PR runs. Inspect [Rakazo CI](https://github.com/gibbonmi/rakazo/blob/main/.github/workflows/ci.yml) and [T3 CI](https://github.com/gibbonmi/t3code/blob/rakazo/desktop-0.1.16/.github/workflows/ci.yml) before adding another filter. Rakazo's changed-areas.sh and T3's ci-changes.cjs cover different dependency graphs. Keep each repo's own policy.

1. Sample the last 10 merged PRs per fork if available, otherwise report the smaller sample. Separate docs, UI, backend and shared changes. Record runner minutes by runner type, queue time, attempts, cancellations, first actionable failure and flaky reruns. Sum job time for cost and measure elapsed time separately. Mark missing data unknown.
2. Pick the largest evidenced waste. Examples include duplicate runs for one change, repeated setup or broad suites triggered by unrelated inputs. Check the dependency and required-check rules before suggesting a skip.
3. Replay a proposed rule against historical diffs and deliberately affected fixtures. Compare it with full validation in shadow mode on a bounded sample. Include unknown paths and classifier failures. Fall back to full validation on uncertainty. Preserve required checks and main/release coverage.
4. Ship one reversible change only if the avoided work is measurable. Compare like-for-like runner minutes per merged PR and time to first meaningful failure. Revert for any missed affected failure, lost required check or materially worse feedback.
5. Deliver one maintenance digest with cost, evidence, risk and the next decision. Group repeated symptoms but retain each run link. No automatic reruns, upstream merges or new issues per alert.

**Fork review each week.** Record upstream and fork revisions, custom edits outside integration directories, conflicts, upgrade time and code that upstream now replaces. Evaluate Rakazo fixes selectively and test a matching T3 frontend/backend pair in isolation. Confirm ordinary T3 works with integration disabled. Aim for under an hour of routine upkeep per week. If missed twice, prioritize removing a customization before expanding the feature set.

### Measure the outcome across both forks

For one completed outcome, link each contributing PR, branch and run. Sum actual job time across attempts, including cancelled attempts where available. Count each run once. Keep time by runner type and report billing separately where prices are known. Record local development time separately. Distinguish the cost of many attempts from the wait for a single result.

For example, a five-minute job repeated on four pushes consumes 20 runner minutes even if only the last attempt reaches review. A faster final run can hide a more expensive workflow. Compare similar changes and inspect why those runs existed before recommending any job be removed.

### Keep upgrades reversible

- Record the exact working T3 desktop, custom frontend, backend and Rakazo revisions. Keep a known-good pair available before testing an upgrade.
- Evaluate changes in an isolated checkout. Separate generally useful upstream fixes from integration-specific behavior. Prefer a supported extension point, then a small adapter, then a focused upstream contribution. Own a fork-specific implementation only when the gap is demonstrated.
- Rehearse import, Ask Chief, plan approval, one representative check, reconnection, branch acceptance and ordinary T3 fallback. Verify old and new clients where a shared contract changed. If persistent state changes, validate recovery on a disposable copy first.
- Summarize what changed, what failed, what can be removed and whether the time saved justifies the upgrade. Keep the working pair when evidence is insufficient.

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

### Copyable handoff

```text
Outcome and linked tasks:
Owner / writer / reviewer:
Current refs and worktree:
Last verified result and evidence:
Still unknown or awaiting a decision:
Next action and where to resume:
Conditions that would invalidate this handoff:
```

### When to change this file

Update the current decision when the active experiment, its evidence or its stopping condition changes. Correct obsolete assumptions in place. Record daily activity on the task. Keep sensitive identifiers, credentials, raw study notes and private conversations out of source control.

**Review question:** What did this change remove from the list of things an engineer must remember, reopen, reconcile or maintain?
