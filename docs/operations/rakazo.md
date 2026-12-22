# Run the Rakazo project view

Choose **Rakazo projects** in the sidebar to see one Rakazo workspace (a Rakazo Space). The header names it and opens the account's other workspaces. On desktop that menu also shows the signed-in email. T3 keeps its own providers, projects and threads. Rakazo authorizes bot and project data separately.

## Use the installed desktop app

Start the local Rakazo API and web app. Use a checkout that matches the installed T3 release and follow the [custom frontend guide](../user/custom-frontends.md). From the fork root run the web client alone.

```sh
RAKAZO_DESKTOP=1 VITE_RAKAZO_ORIGIN=http://127.0.0.1:5173 VITE_RAKAZO_API_ORIGIN=http://127.0.0.1:3100 T3CODE_PORT_OFFSET=0 pnpm exec vp run dev:web
```

Leave the T3 HTTP and WebSocket overrides unset. Save drafts before switching. Paste the printed Local URL into **View → Use Custom Frontend…** in T3. Choose **Trust and Use** only for a checkout you trust, including future edits. Keep Vite running. **View → Restore Bundled Frontend** switches back.

Select **Rakazo projects** and sign in with a local Rakazo email and password. This development-only relay requires IPv4 loopback for both Vite and the API. It streams a fixed set of reads, relays the panel's writes (import, ask, plan approval, acceptance, a task's next model) only when the request names its workspace, relays a chat read only for a single task in a named workspace, and handles native sign-in and sign-out without forwarding cookies. The renderer holds the session in memory while you navigate. A reload requires a new sign-in. Links to the Rakazo web app use the browser's separate login. If Projects is restricted, the authorized bot roster remains available.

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
- It refuses an instance that sets environment variables or launch arguments, or that uses a Claude home other than the one T3 signed in from.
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

Rakazo keeps one project per repository in a workspace, so **Try again** after an unanswered request opens the project the first request saved. Switching workspace, signing out or losing access drops an unfinished import, and a later reply is ignored. A refused import re-reads the list.

## Check for overlapping work

Before you choose **Approve plan** in Rakazo or start a T3 thread that will change files, look for the same work in both apps. This manual check can show an overlap, but it can't rule one out. Neither app locks work for the other, so someone can start right after you look.

1. Open the issue or pull request on its host and copy the full link, such as `https://github.com/pingdotgg/t3code/pull/22889`. Opening it confirms that you have access now and shows the host, repository and current state. An issue and its pull request have different links, so check both.
2. Paste the link into T3's command palette (`Cmd/Ctrl+K`). A thread linked to that pull request shows **PR: #22889** in its row. A thread linked to an issue shows **Issue:** and the number. Use the full link, because the short form `pingdotgg/t3code#22889` also matches the same repository path on another host.
3. In **Rakazo projects**, pick the workspace and a project that could hold the work, then choose **Refresh**. Enter the link in **Find task or bot**. A Rakazo task has no issue or pull request field, so the search finds a link only in a task's title. It also matches part of a number. For example, `https://github.com/pingdotgg/t3code/pull/2288` also finds a title that ends in `pull/22889`, which is a different pull request. Repeat this step for each project that could hold the work.
4. Open every result before you rely on it. T3 keeps listing threads from an offline environment, so check that the thread doesn't say its environment is offline or reconnecting. In Rakazo, select the task, wait for it to load, then choose **Open in Rakazo** to read the request. A project's name doesn't prove which repository it uses. Run `git remote -v` in its checkout to confirm the host and repository.

Treat a result as overlapping work only when it names one of those exact links and you can open it now. A similar title is a reason to read further, not a match.

No result means that you don't know. The palette leaves out archived threads, side chats and subagents. The Rakazo panel lists only your own tasks. If a link won't open or a task reads **Task unavailable**, don't guess what it covers. An empty search, an old result or a similar title is never a reason to approve or start.

### Decide who acts next

- If the other work is running or has changes waiting for review, leave your plan unapproved or your thread unstarted. A draft plan grants nothing while it waits.
- If the other work belongs to someone else, leave it alone. Ask them whether to wait, hand over or split the work.
- If both are yours, pick one to continue. Approve or start it only after the other shows no run in progress.
- If you can't tell who owns the other work or whether it stopped, ask before you approve or start anything.

An issue's assignee is someone to ask, not the owner of an approval. Only the Rakazo task's owner can approve its plan. An approval in T3 belongs to the thread that asked for it.

### Keep private references out

Rakazo takes the task title from the first line of an Ask, up to about 80 characters. When you accept the change, the title becomes the commit subject and part of the branch name. Name an issue there only if it may appear in Git. The command palette sends your search to every connected T3 environment, so don't paste a private link that one of them shouldn't see. Don't use **Ask** only to record a link, because each new Ask creates a task.

## Ask Chief

The open project shows a prompt for the workspace's bot (Chief unless another is picked) and T3's own model picker. The picker lists each model that a ready, signed-in T3 provider runs and that the account's OpenAI-compatible model connection named **T3 Code** enables in Rakazo. Both sides name a model `instanceId/slug`, such as `claudeAgent/claude-opus-5-5`, so two instances that run the same model stay separate, and a bare slug matches nothing. Models hidden or turned off in T3 stay out. An id that another OpenAI-compatible connection also enables is left out, because a task names a model and not a connection. The panel says when the connection enables models it leaves out, or when the connection is missing, and links to Rakazo.

The bot's own model is picked first when it is on the list. A bot default that T3 would run never appears any other way, so it cannot get around a hidden, turned-off, unready or shared model. A default from another provider is offered last.

The picker shows a model's effort levels only when the **T3 Code** connection has reasoning on for that model in Rakazo. It offers the levels that both T3's model and the connection support. A model left alone starts on the level saved for it on the connection, or **Medium** when none is saved. An effort you picked carries to the next model you pick if that model has it. Otherwise the next model starts on its own level.

**Ask** creates one task in that project with the picked provider, model id and effort, then opens it. Nothing else starts. **Try again** after an unanswered request returns the task the first request created. If you change the prompt, bot or model instead, **Ask** creates a new task. Each project keeps its own draft, the bot it is for, and its own model for each bot. T3 holds them and the last open project in memory for one account on one Rakazo. A reload, another account or the end of the Rakazo session clears them. In a browser, the panel notices a sign-out or another account at its next [account check](#verify-the-connection). If Rakazo no longer lists the bot, it stays named and reads **(Unavailable)**, and **Ask** stays off until you pick another.

The panel stays on the open project when T3 regains focus, reconnects or refreshes, even if Rakazo now lists another project first. The same account returns to that project after leaving the panel. If the project is archived, the panel opens no other in its place. Another account starts on its own default project.

If Rakazo refuses to open a listed task, the panel returns to that task's project. If the account loses access to Projects in that workspace, the panel shows a message there. If the account loses access to the workspace itself, the panel opens the account's default workspace.

If Rakazo runs a different model than the one picked, a warning says so.

### Change the model of a task's next turn

An open task shows **Next turn** with the same picker. A pick saves the model and effort on that task and starts nothing. The bot's next turn in that task uses it. Earlier turns keep the model they ran on, and the bot's own model and other tasks do not change. The picker is locked while the bot is planning, working or asking, because a run keeps the model it started on. When the bot's own model comes from another provider, the picker lists it as the bot's default, and picking it puts the task back on the bot's own model. When the workspace sets one model for everyone, the task still saves your pick and a warning names the model Rakazo runs.

### When a model is unavailable

A model that T3 or Rakazo no longer offers stays named and reads **(Unavailable)**. The panel never puts another model in its place. **Ask** stays off until you pick an offered model. Before it creates a task or saves a next turn, the panel reads the **T3 Code** connection again. If Rakazo dropped the model or the effort in the meantime, the panel sends nothing and says that Rakazo no longer offers it.

A draft plan shows its steps, files and named checks. **Approve plan** grants exactly that version and worktree, with the same keys Rakazo's own client uses, then sends the bot the same message to continue. A change with files and no running agent offers **Accept on new branch**. When a bot answers a task without a plan or patch, the open task shows the bot's latest reply as plain text. The task reads **Answered** once no run is open and Rakazo reports that the bot answered the latest prompt. The task list, the status counts and the task itself show the same label. The label stays when you select another task. A later prompt clears it until the bot answers again. New and answered questions appear under **Tasks**. The panel reads only the selected task's conversation. An older Rakazo server doesn't report answers, so the panel infers **Answered** from the selected task's conversation, and questions you haven't selected still show **New**. Check results are the local checks Rakazo ran. The panel says that remote CI is unavailable instead of treating it as passed. Recovery, redo, comments and undo stay in Rakazo.

## Verify the connection

Choose a task, open it in Rakazo, and run a check there. The T3 pane should update on the project signal. When a patch is replaced, its old results stay off the replacement. Refresh reconnects the stream after an interruption. A failed read clears the old task content. If sign-in fails, verify Projects access and the selected browser profile.

The workspace roster includes visible bots even when the selected project has no tasks. Select a bot to open its chat in Rakazo, or use **Open project** to start work there. The bot status covers the workspace. Task counts apply only to the selected project. Every read and the notification stream name the chosen workspace with `x-rakazo-space-id`. If its membership ends, the panel returns to the session's own workspace. Links open the Rakazo web app in the browser's own workspace selection, which T3 does not set.

In a standalone browser the panel first asks Rakazo which account is signed in (`/rpc/me`). Rakazo refuses that call in a paused workspace, so the panel then reads the workspace list and asks in one that isn't paused. This check only identifies the account. It doesn't change which workspace opens. Every other call names the account with `x-rakazo-expected-user-id`. Rakazo refuses the call if another account has signed in since, and the panel starts over for the new one. If nobody is signed in or every workspace is paused, the panel shows **Sign in to Rakazo**, reads nothing else, and clears the drafts and the open project. If the check fails any other way, the panel says Rakazo is disconnected and keeps them. The panel checks again when T3 regains focus, reconnects or refreshes, and after a refused call. The desktop panel treats each sign-in as its own account.

The panel reads the account's id in a standalone browser, the workspace list with its bot roster, the authorized repositories, project lists, task lists, the selected task with the latest page of its own chat, and the notification stream. A failed or mismatched chat read hides only the reply. The desktop relay accepts chat reads for a single task and only sends the continuation for an approved plan to the expected task thread. It re-reads the authorized repositories only on a projects signal or a reconnect, because listing them inspects each checkout. It also reads the account's model connections once per watch and again before an ask or a model change, keeping only each connection's provider, name, protocol, model ids and reasoning settings. Its writes are a confirmed import or restore, an ask, a plan approval with its continue message, an acceptance, and a task's next model. The desktop relay passes a model change only when it names one task and nothing but an `instanceId/slug` model id with one of the five effort levels, or clears all three. It never copies a browser credential to the T3 server or sends a patch into a model prompt. The notification endpoint is shared across the space. The connector discards unrelated frames.

Unset `VITE_RAKAZO_ORIGIN` and restart or rebuild to restore the standard home screen. This leaves all tasks and threads in place.
