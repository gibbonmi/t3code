# Run the Rakazo project view

Choose **Rakazo projects** in the sidebar to see one Rakazo workspace (a Rakazo Space). The header names it and opens the account's other workspaces. On desktop that menu also shows the signed-in email. T3 keeps its own providers, projects and threads. Rakazo authorizes bot and project data separately.

## Use the installed desktop app

Start the local Rakazo API and web app. Use a checkout that matches the installed T3 release and follow the [custom frontend guide](../user/custom-frontends.md). From the fork root run the web client alone.

```sh
RAKAZO_DESKTOP=1 VITE_RAKAZO_ORIGIN=http://127.0.0.1:5173 VITE_RAKAZO_API_ORIGIN=http://127.0.0.1:3100 T3CODE_PORT_OFFSET=0 pnpm exec vp run dev:web
```

Leave the T3 HTTP and WebSocket overrides unset. Save drafts before switching. Paste the printed Local URL into **View → Use Custom Frontend…** in T3. Choose **Trust and Use** only for a checkout you trust, including future edits. Keep Vite running. **View → Restore Bundled Frontend** switches back.

Select **Rakazo projects** and sign in with a local Rakazo email and password. T3 never saves your password. You stay signed in across reloads and restarts of T3, Vite, Rakazo or the computer until you sign out or Rakazo rejects the session. This needs no keyring.

The relay in Vite holds Rakazo's session token. The page gets only a random handle that works on that relay for that Rakazo, and keeps it in browser storage. The relay saves the token and account email as `rakazo-session.bin` in the secret store of the checkout's development state. Only your user account can read the file, but it isn't encrypted.

| Vite runs from                     | Secret store                           |
| ---------------------------------- | -------------------------------------- |
| A Git worktree                     | `.t3/userdata/secrets` in the worktree |
| The main checkout                  | `~/.t3/dev/secrets`                    |
| Either, with `--home-dir <folder>` | `<folder>/userdata/secrets`            |

Outside a worktree, `T3CODE_HOME` works like `--home-dir`. The relay never uses the installed app's `~/.t3/userdata`, even if you name `~/.t3`.

The store holds one session, so a later sign-in replaces it. You also sign in again after you change the checkout, its state folder, Vite's port, or the Rakazo web or API address.

If the page says that T3 couldn't save your sign-in, you may have to sign in again after Vite restarts. Vite's log gives the reason when the secret store refused it. T3 tries again when its window regains focus, comes back online or the computer wakes, and never undoes a later sign-in or sign-out in another window.

Earlier versions kept the token in the encrypted desktop connection catalog. T3 deletes it from there when the page first opens, and you sign in once more. That doesn't end the old session in Rakazo.

Choose **Sign out of Rakazo** to end the session in Rakazo and delete the saved copy. T3 warns you if either may remain. Links to the Rakazo web app use the browser's separate login. If Projects is restricted, the authorized bot roster remains available.

This development-only relay requires IPv4 loopback for both Vite and the API. It streams a fixed set of reads, relays the panel's writes (import, ask, plan approval, acceptance and its undo, a task's next model, a message, an answer to a bot's question, a recovery, a check, and a stop or retry of a run) only when the request names its workspace, relays a chat read, a message, an answer, a stop or a retry only for the chat of a single Projects task in a named workspace, and handles native sign-in and sign-out without forwarding cookies. Vite refuses to serve the secret store.

## Use a standalone browser

1. Start Rakazo with Projects enabled for the space and user. Use a disposable development instance first. Open a repository and create a task in Rakazo.
2. Choose the exact browser origin where this fork will run. Add that origin to the Rakazo API's `RAKAZO_EXTRA_AUTH_ORIGINS` and restart the API. Only trust an origin you control. This setting allows credentialed API requests from that origin. Remove it when the pilot ends.
3. Open the Rakazo web app and sign in. Use the same browser profile and a same-site hostname for both apps so the session cookie can travel. For local development use 127.0.0.1 for both, with distinct ports.
4. From the fork root, start T3 with the Rakazo web **origin**, without a path or trailing slash. Set `VITE_RAKAZO_API_ORIGIN` separately when using the Rakazo Vite development server. Its preflight response omits the credential header. For a single origin that handles credentialed requests directly, omit the API override. Use HTTPS except on loopback.

```sh
VITE_RAKAZO_ORIGIN=http://127.0.0.1:5173 VITE_RAKAZO_API_ORIGIN=http://127.0.0.1:3100 pnpm exec vp run dev
```

5. Open the local web URL the T3 development runner prints, pair with that T3 instance, and choose **Rakazo projects**. Check that the actual browser origin matches the one authorized in step 2. The runner may choose another port. Serving a built app requires setting the same variable at build time.

## Let Rakazo bots run T3's Claude models

T3 can serve its Claude models to a local Rakazo at `http://127.0.0.1:11439/v1`. No other process is needed. The gateway is off until the environment sets `RAKAZO_MODEL_GATEWAY=1`. It needs Linux, macOS or WSL.

1. Create the gateway key once. Skip this step if the file exists.

```sh
(umask 077; set -C; mkdir -p ~/.local/state/rakazo && openssl rand -hex 32 > ~/.local/state/rakazo/t3-model-key)
```

2. Stop any other process that holds port 11439, such as the earlier model companion.
3. Start one host with `RAKAZO_MODEL_GATEWAY=1`:
   - With the installed desktop app and a custom frontend, add the variable to the `dev:web` command above. That host also needs `RAKAZO_DESKTOP=1`.
   - With a T3 server built from this fork, set the variable for the server or for the desktop app that starts it.
4. Look for `Rakazo model gateway: ready at http://127.0.0.1:11439/v1` in the log. If the gateway cannot start, the log says why and T3 keeps running without it.
5. In Rakazo, open **Settings → Models** and add an **OpenAI-compatible** connection named **T3 Code**. Use that address, the **Chat Completions** protocol and the contents of the key file. The Rakazo API and worker also need a `RAKAZO_MODEL_ENDPOINT_GRANTS` entry for the account, the Space and the address.

The gateway starts and stops with its host. A Vite restart cancels the turns in progress. The gateway reads the key when it starts, so restart the host after you replace the key.

### Which models it serves

The gateway reads T3's own provider list and settings for every request. A change in T3 applies to the next request. There is no separate list to maintain.

- It serves only Claude, because Claude Code can run with no tools. Codex and Antigravity always give the model tools of their own, which Rakazo cannot see or approve. No other provider has been checked.
- It serves an instance that T3 shows as enabled, installed, signed in and ready. It leaves out the models hidden in T3.
- It refuses an instance that sets launch arguments or any environment variable except `CLAUDE_CODE_ENABLE_TODO_TOOLS`, or that uses a Claude home other than the one T3 signed in from.
- `GET /v1/models` logs the models it serves and the reason for each instance it skips. A request for a model it does not serve gets the reason in the 404 response.

The `dev:web` host reads the files that the installed T3 server saves under `~/.t3`. It sees a provider's state as T3 last saved it.

### Which effort a turn uses

A request can name `reasoning_effort` as `low`, `medium`, `high`, `xhigh` or `max`. The gateway passes that level to Claude Code. It answers 400 with the accepted levels when the model does not offer the requested one. It never substitutes another level.

A request without a level uses the first of these that applies:

1. `xhigh` on an Opus model that offers it.
2. The level saved with T3's default model, when the request names that instance and model.
3. The model's default level in T3.

Rakazo sends its own thinking level once the connection has reasoning on. A bot without a chosen level then sends `medium`, on Opus too.

### Limits

- Each request is one new Claude Code process with no tools, settings, hooks, MCP servers or saved session. Rakazo runs every tool and asks for every approval.
- The gateway accepts text and tool calls, up to 8 MiB for each request, with four turns at once and ten minutes for each turn. It refuses images.
- It listens on IPv4 loopback, needs the key on every request and refuses browser requests. Anyone who has the key can use your Claude quota.

## Import a repository

**Repositories** lists each repository the Rakazo server authorizes for the workspace that has no open project there, with its branch. **Import…** opens the change in place: the workspace, the desktop account and the project with its branch. **Cancel** or Escape changes nothing. **Import project** saves it and opens it. Rakazo pins the branch head at that moment, and the project shows that commit next to its branch. Importing starts no task and assigns no bot.

An archived project appears as **Restore…** with its saved name, branch and pinned commit. Restoring keeps that base. Archiving stays in Rakazo.

Rakazo keeps one project per repository in a workspace, so **Try again** after an unanswered request opens the project the first request saved. If someone archived that project since, T3 restores nothing and offers **Restore…** instead. Switching workspace, signing out or losing access drops an unfinished import, and a later reply is ignored. A refused import re-reads the list.

## Check for overlapping work

Before you choose **Approve plan** or let a T3 thread change files, look for the same work in both apps. This manual check can show an overlap but can't rule one out. Neither app stops the other from writing.

1. Open the issue or pull request on its host. Check its repository and state, then copy the full link, such as `https://github.com/pingdotgg/t3code/pull/22889`. Its short form is `pingdotgg/t3code#22889`. An issue and its pull request have separate references.
2. T3's command palette sends what you type to every connected environment. If any of them shouldn't see the reference, skip this step and count T3 as unchecked. Otherwise press `Cmd/Ctrl+K` and search for the link, then the short form.
3. In **Rakazo projects**, pick the workspace and a likely project, then choose **Refresh**. Search for both forms in **Find task or bot**, which matches task titles and bot names but not chat. Repeat for other likely projects.
4. Treat each result as a lead. Both searches can match part of a longer reference, so `#2288` can find a title with `#22889`. Open only relevant results that you're allowed to see. Confirm that the host, repository and number are the same, that the work covers the same changes, and that the thread's environment is connected.

Don't rely on a title alone. Ask titles are shortened near 80 characters, which can drop a link or cut its number. If you can't confirm a result's repository, owner, current state or your access to it, leave it uncertain.

Both searches leave work out. For example, the palette omits subagents, and the Rakazo panel lists only your own tasks. An empty search or an old result is no reason to approve or start.

If work overlaps, hold your plan or thread until the other work's owner agrees who continues. Leave other people's work running. An inactive writer can still have edits waiting for review, even when both tasks are yours. Review those edits and decide what to keep first. A stopped writer doesn't give you permission to write.

Only a Rakazo task's owner can approve its plan. A T3 approval belongs to the thread that asked. Being the author or assignee of the issue or pull request grants neither.

The first line of an Ask becomes the task title. When you accept, the title also becomes the commit subject and part of the branch name. Keep private references out of that line, and don't create an Ask only to record a link.

## Ask Chief

The open project shows a prompt for the workspace's bot (Chief unless another is picked) and T3's own model picker. The picker lists each model that a ready, signed-in T3 provider runs and that the account's OpenAI-compatible model connection named **T3 Code** enables in Rakazo. Both sides name a model `instanceId/slug`, such as `claudeAgent/claude-opus-5-5`, so two instances that run the same model stay separate, and a bare slug matches nothing. Models hidden or turned off in T3 stay out. An id that another OpenAI-compatible connection also enables is left out, because a task names a model and not a connection. The panel says when the connection enables models it leaves out, or when the connection is missing, and links to Rakazo.

The bot's own model is picked first when it is on the list. With a Rakazo too old to report a default, a bot default that T3 would run never appears any other way, so it cannot get around a hidden, turned-off, unready or shared model. A default from another provider is offered last.

A bot without a model of its own starts on what Rakazo reports it would run, such as **Chief default · Claude Opus 5.5 · Claude**. So does a bot whose own model isn't the one Rakazo would run, or isn't on the picker's list. **Ask** then names no model, so Rakazo applies its own choice when the task starts, at an effort the panel doesn't show. Pick any other model to name it instead, or pick the default again to go back. The label shows what Rakazo knows:

- **(not confirmed)** means Rakazo could not find out in time whether that model starts. **Chief default (not confirmed)** means it could not even name the model. You can still ask. The label settles at the next read.
- **Choose model** means Rakazo has no model that can start, or is too old to report one. **Ask** stays off until you pick one.
- **Loading…** means the default is still being read, because the panel has just opened, Rakazo has signalled a change, or the panel was not listening for a while and may have missed one. An import, an ask, an approval or an acceptance doesn't cause it by itself. **Ask** waits for it unless you pick a model.
- **(Unavailable)** on a default means Rakazo reports that the bot's own model can't start.

T3 doesn't check a model that Rakazo reports, because Rakazo may reach it through another machine or connection. If the run fails, the task shows the error and **Retry run**.

The picker shows a model's effort levels only when the **T3 Code** connection has reasoning on for that model in Rakazo. It offers the levels that both T3's model and the connection support. A model left alone starts on the level saved for it on the connection, or **Medium** when none is saved. An effort you picked carries to the next model you pick if that model has it. Otherwise the next model starts on its own level.

**Ask** creates one task in that project with the picked provider, model id and effort, or with none for Rakazo's default, then opens it. Nothing else starts. **Try again** after an unanswered request returns the task the first request created. If you change the prompt, bot or model instead, **Ask** creates a new task. Each project keeps its own draft, the bot it is for, and its own model for each bot. T3 holds them and the last open project in memory for one account on one Rakazo. A reload, another account or the end of the Rakazo session clears them and removes **Try again**. In a browser, the panel notices a sign-out or another account at its next [account check](#verify-the-connection). If Rakazo no longer lists the bot, it stays named and reads **(Unavailable)**, and **Ask** stays off until you pick another.

If a reload, another account or the end of the session removes **Try again** before Rakazo answers, the task may still have been saved. Another ask, here or in Rakazo, could then create a second one. Look for the first task before you ask again.

1. Go back to the same account, workspace and project, then choose **Refresh**.
2. Look for a task with the same bot and the first line of your prompt as its title. A long title is shortened near 80 characters.
3. Select the task and find its first message under **Conversation**. Choose **Show older messages** if the chat is long.
4. Compare that message with your whole prompt, because an older task can have the same title. If they match, continue in that task, unless it could be an earlier ask with the same prompt.

A missing task or an empty chat doesn't prove that the ask failed. Rakazo saves the task before the prompt, so the prompt may still arrive. An empty task may also be an older one. Don't send the prompt to it. Check the list and the chat again later. Neither app can confirm that a lost ask failed, so ask again only if you can accept a second task.

The panel stays on the open project when T3 regains focus, reconnects or refreshes, even if Rakazo now lists another project first. The same account returns to that project after leaving the panel. If the project is archived, the panel opens no other in its place. Another account starts on its own default project.

If Rakazo refuses to open a listed task, the panel returns to that task's project. If Rakazo answers with a server error instead, such as a 503, the panel keeps the project, the draft and **Try again**, and shows **Task unavailable** in place of the task. **Refresh** asks for that task again. If only the task's reply is lost, the panel checks access and reads the project again without that task. The draft and **Try again** then stand beside **Task unavailable**. Regaining focus or an update from Rakazo doesn't ask for that task again. **Refresh**, selecting the task or reconnecting after a lost connection does. If the account loses access to Projects in that workspace, the panel shows a message there. If the account loses access to the workspace itself, the panel opens the account's default workspace.

If Rakazo runs a different model than the one picked, a warning says so.

### Change the model of a task's next turn

An open task shows **Next turn** with the model Rakazo reports for it and the same picker. The label reads **(not confirmed)** or **(Unavailable)** as above, **Model not confirmed** when Rakazo can't name the model for a task with its own choice, and **Choose model** when no model can start and none is saved. With a Rakazo too old to report new-task models, **(Unavailable)** means that the **T3 Code** connection or T3 no longer offers the model. A pick saves the model and effort on that task and starts nothing. The bot's next turn in that task uses it. Earlier turns keep the model they ran on, and the bot's own model and other tasks do not change. The picker is locked while the bot is planning, working or asking, because a run keeps the model it started on. When the bot's own model comes from another provider, or Rakazo picks the bot's model, the picker lists it as the bot's default, and picking it puts the task back on that default. When the workspace sets one model for everyone, the task still saves your pick and a warning names the model Rakazo runs.

### When a model is unavailable

A picked model that T3 or Rakazo no longer offers stays named and reads **(Unavailable)**. The panel never puts another model in its place. **Ask** stays off until you pick an offered model. Before it creates a task or saves a next turn, the panel reads the **T3 Code** connection again. If Rakazo dropped the model or the effort in the meantime, the panel sends nothing and says that Rakazo no longer offers it.

A draft plan shows its steps, files and named checks. **Approve plan** grants exactly that version and worktree, then sends the bot a message to continue. The task reads **Starting** and says that the plan is approved and the bot is starting until a read shows what the go-ahead did, even if Rakazo's reply to it never comes. If the go-ahead fails or Rakazo refuses it, the task reads **Stopped** again and says why. If Rakazo doesn't answer, **Try again** repeats the same grants and message under the same keys. The panel withdraws **Try again** when it reads that the bot is working, that the bot is waiting for input and Rakazo would not take the approval, that the plan changed, or that the task stopped after a newer message from you. Once a task has stopped, it also withdraws **Try again** if it can't read the task's chat or finds none of your messages in the latest page. Choose **Refresh** to read the chat again. If **Try again** doesn't return, send the bot a message under **Conversation** to continue. The panel also holds **Approve plan** back while the task's chat shows an open run, except while the bot has a question open and Rakazo reports that it would take the approval. That approval sends no message and doesn't answer the question. What you typed as an answer stays, and the bot goes on once you answer. Once Rakazo has an answer to every open question, the task reads **Starting** until the next read. Until the bot goes on, an approval, an answer and a message wait for one another, because an answer or a message that arrives before the approval would resume a bot that can't write yet. An older Rakazo doesn't report this, so there you approve once the question is answered and the bot has stopped. A change with files and no running agent offers **Accept on new branch**. If Rakazo refuses it, the task shows the refusal with the revision it is about until you accept again, even once the bot has saved a newer revision. If Rakazo doesn't answer, **Try again** repeats the acceptance only while a fresh read still offers it, so not once you have approved a newer plan. When the bot revises the plan of a task that already has a change, the new plan and its **Approve plan** show above that change. The task reads **Answered** once no run is open and Rakazo reports that the bot answered the latest prompt. The task list, the status counts and the task itself show the same label. The label stays when you select another task. A later prompt clears it until the bot answers again. New and answered questions appear under **Tasks**. Check results are the local checks Rakazo ran. The panel says that remote CI is unavailable instead of treating it as passed. Redo and line comments stay in Rakazo.

### Talk to the bot in a task

**Conversation** in the open task shows what you and the bot wrote, newest at the bottom, with the error of a failed run that can't be retried. The bot's words and questions show as Markdown, with any HTML as plain text. Your own show as typed. The message that an approval sends shows as **You approved plan v1**. An approval beside a question sends none, so the same line shows at the time Rakazo recorded the approval, and goes if that approval is withdrawn. Steps, tool calls and files stay in Rakazo. **Show older messages** reads one more page. The panel holds the newest page of up to 100 messages and one more for each older page you read, so the oldest drop off as new ones arrive. The panel reads only the selected task's conversation, and a reply appears once it is complete.

Write under the conversation to ask for changes, reply or continue a stopped task. `Cmd/Ctrl+Enter` sends. A message sent while the bot works reaches that run, one sent while it waits for your answer counts as the answer, and "stop" on its own stops the run, as in Rakazo. An archived task takes no messages. **Send** waits while the panel stops a run, runs a check, recovers the task or saves its next model, and while an approval or an answer to the bot's question is on its way. If Rakazo doesn't answer, **Try again** sends the same message under the same key, so it arrives once. A draft, a message on its way and the reason Rakazo refused one stay with their account, workspace and task until you reload, change account or end the session, so you can switch tasks while a message is sending.

A question the bot waits on shows above the message box with its choices, a field for your own words or the tool's form. Each question sends on its own. If Rakazo refuses an answer, the panel says why and keeps what you typed. Once the question has closed, **Dismiss** removes it. While the conversation can't be read, the panel takes no answers and reads no older messages. Passwords and drafts for other people can't be answered here, so those link to Rakazo. A question from a connected tool doesn't notify T3, so it appears at the next update from Rakazo or when you choose **Refresh**.

### Stop, retry, recover, check or undo

An open task shows only the actions that fit its state. While one runs, its button says so and the others wait, except **Stop run**. Checks and recovery also wait while you send a message. If Rakazo refuses an action, the task shows Rakazo's reason until the task moves on. If the task had already moved on, the reason stays until it moves on again or you choose another action. If Rakazo doesn't answer, the panel reads the task again before it offers anything. While the task is still as you saw it, the same action repeats the lost request, and Rakazo does it once. **Stop run** is the exception. The panel never repeats a stop, and choosing it again stops the run now shown. While the panel can't read which run is going, **Stop run** stops whatever runs at that moment. If the task changes while a confirmation is open, the confirmation closes, nothing is sent, and the task says so. When Rakazo can't say whether the files changed, as with a very large patch, the next read of the task also closes an open **Start over…** confirmation. Stop, recovery and undo also name the run, task version or acceptance you saw, so Rakazo refuses one that arrives after the task moved on. A Rakazo without that check ignores the names and acts on the task as it is.

- **Stop run** ends the bot's current turn while it plans or works. What the bot already did is kept. A stopped change can still be checked, and accepted unless you approved a newer plan since.
- **Retry run** appears with the error of a failed run that Rakazo can run again. It starts from the same message. Rakazo refuses it once something newer was asked.
- When a write stopped partway or files changed outside the agent, the task offers the ways out. **Keep these edits** saves the files as they are now as the task's change. **Resume** clears the interruption. **Start over…** asks first, then discards everything changed in the task's worktree. The plan then needs a new approval.
- **Run checks** runs the approved plan's checks that have no result for the current change. **Run … again** repeats one check. A new revision starts without results.
- **Undo acceptance** asks first, then deletes the accepted branch and keeps the change, so you can accept it again. Rakazo leaves a branch that has moved or is checked out, and says so. The button reads **Clear acceptance** when the branch is already gone, and **Remove branch** when an unfinished undo left one behind.

## Verify the connection

Choose a task with a change and an approved plan, then choose **Run checks**. The result should appear under **Local checks**. When a patch is replaced, its old results stay off the replacement. Refresh reconnects the stream, so the default model reads **Loading…** until it is read again. If a read fails, the page keeps what it last read and [tries again](#when-rakazo-goes-away). If sign-in fails, verify Projects access and the selected browser profile.

The workspace roster includes visible bots even when the selected project has no tasks. Select a bot to open its chat in Rakazo, or use **Open project** to start work there. The bot status covers the workspace. Task counts apply only to the selected project. Every read and the notification stream name the chosen workspace with `x-rakazo-space-id`. If its membership ends, the panel returns to the session's own workspace. Links open the Rakazo web app in the browser's own workspace selection, which T3 does not set.

In a standalone browser the panel first asks Rakazo which account is signed in (`/rpc/me`). Rakazo refuses that call in a paused workspace, so the panel then reads the workspace list and asks in one that isn't paused. This check only identifies the account. It doesn't change which workspace opens. Every other call names the account with `x-rakazo-expected-user-id`. Rakazo refuses the call if another account has signed in since, and the panel starts over for the new one. If nobody is signed in or every workspace is paused, the panel shows **Sign in to Rakazo**, reads nothing else, and clears the drafts and the open project. If the check fails any other way, the panel keeps them and [tries again](#when-rakazo-goes-away). The panel checks again when T3 regains focus, reconnects or refreshes, and after a refused call or a lost task reply. The desktop panel treats each sign-in as its own account.

The panel reads the account's id in a standalone browser, the workspace list with its bot roster, the authorized repositories, project lists, task lists, the selected task with the latest page of its own chat and older pages on request, and the notification stream. A failed or mismatched chat read says so, shows nothing from the other chat, holds messages back, and hides **Try again** for an approval once its task has stopped. The desktop relay accepts chat reads, messages and answers only when they name one task and no bot, group or side chat. A message or an answer to the bot also names the thread it expects, and Rakazo refuses it if the task's chat is another one. A plan's approval key still carries only that approval's own words, and the relay passes no password fields. The panel reads each active bot's computer status once connected and again on a computer, run or roster signal. A failed status read keeps the last known answer. It also reads the account's model connections once per watch and again before an ask or a model change, keeping only each connection's provider, name, protocol, model ids and reasoning settings. Its writes are a confirmed import or restore, an ask, a plan approval with its continue message, an acceptance or its undo, a recovery, a check, a stop or retry of a task's run, a task's next model, a message in a task's chat, and an answer to a question there. The desktop relay passes a model change only when it names one task and nothing but an `instanceId/slug` model id with one of the five effort levels, or clears all three. It never copies a browser credential to the T3 server or sends a patch into a model prompt. The notification endpoint is shared across the space. The connector discards unrelated frames.

The authorized repositories come with the model each bot's new tasks would run. Listing repositories inspects each checkout, which can take seconds, so the panel never starts a second read while one that covers Rakazo's last signal is under way. It outdates the default when a bot's own model changes, when Projects is turned on for the workspace, and on Rakazo's signals for model settings and workspace policy. It also reads both again, without outdating the default, when T3 regains focus, after each action and when you select a project or task. Until the new listing arrives the panel shows the last repositories, and a task's own reads don't wait for it. A model sign-in that expires sends no signal, so it shows at the next of these reads. The panel keeps one notification stream open for the workspace. Rakazo opens each stream by saying that anything may have changed, and the panel's first read waits up to a second for that. If one of the three announcements that cover the default is missing, the default reads **Loading…** until the stream has lasted 35 seconds, because Rakazo ends a stream it can't fully follow after 30 and loses signals until then. The panel opens a new stream, and outdates the default at once, on **Refresh**, when the browser reports that it is online, and once the stream has been silent for 30 seconds. Rakazo sends a frame at least every 20. The desktop app also checks for that silence when the computer wakes. The page stays on screen meanwhile. If the new stream or a read fails, the panel [tries again by itself](#when-rakazo-goes-away).

### When Rakazo goes away

Rakazo ends the panel's stream when it restarts. The page then keeps the project, the open task and everything you typed, says **Rakazo disconnected. Trying again…** with the time it last read the task, and holds every button that would send something. A default model reads **Loading…**, because Rakazo may come back with another one. You can keep typing. Once Rakazo answers, the page reads the project and the task again. The task list may update first. The line stays and the buttons wait until the open task has been read too. A request that was on its way when Rakazo went away says that it got no answer, as after any lost reply.

The waits between tries start as the ones T3 uses for its own servers: about a quarter of a second after a connection is lost, then 2 to 4 seconds, doubling. They stop growing at 16 to 32 seconds, so the panel is back within about half a minute of Rakazo. They start short again after 30 seconds of connection, which counts only once the page is read and Rakazo's stream has sent something, and at once when you choose **Refresh**, focus or show the window again, wake the computer or get your network back. A try that hasn't read the whole page in 30 seconds counts as failed. While the browser reports that it is offline, the panel waits for the network and says **Check your connection and refresh**. It doesn't try again by itself after a sign-out or a refusal.

Unset `VITE_RAKAZO_ORIGIN` and restart or rebuild to restore the standard home screen. This leaves all tasks and threads in place.
