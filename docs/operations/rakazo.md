# Run the Rakazo project view

Choose **Rakazo projects** in the sidebar to see one Rakazo workspace (a Rakazo Space). The header names it and opens the account's other workspaces. On desktop that menu also shows the signed-in email. T3 keeps its own providers, projects and threads. Rakazo authorizes bot and project data separately.

## Use the installed desktop app

Start the local Rakazo API and web app. Use a checkout that matches the installed T3 release and follow the [custom frontend guide](../user/custom-frontends.md). From the fork root run the web client alone.

```sh
RAKAZO_DESKTOP=1 VITE_RAKAZO_ORIGIN=http://127.0.0.1:5173 VITE_RAKAZO_API_ORIGIN=http://127.0.0.1:3100 T3CODE_PORT_OFFSET=0 pnpm exec vp run dev:web
```

Leave the T3 HTTP and WebSocket overrides unset. Save drafts before switching. Paste the printed Local URL into **View → Use Custom Frontend…** in T3. Choose **Trust and Use** only for a checkout you trust, including future edits. Keep Vite running. **View → Restore Bundled Frontend** switches back.

Select **Rakazo projects** and sign in with a local Rakazo email and password. This development-only relay requires IPv4 loopback for both Vite and the API. It streams a fixed set of reads, relays project creation only when the request names its workspace, and handles native sign-in and sign-out without forwarding cookies. The renderer holds the session in memory while you navigate. A reload requires a new sign-in. Links to the Rakazo web app use the browser's separate login. If Projects is restricted, the authorized bot roster remains available.

## Use a standalone browser

1. Start Rakazo with Projects enabled for the space and user. Use a disposable development instance first. Open a repository and create a task in Rakazo.
2. Choose the exact browser origin where this fork will run. Add that origin to the Rakazo API's `RAKAZO_EXTRA_AUTH_ORIGINS` and restart the API. Only trust an origin you control. This setting allows credentialed API requests from that origin. Remove it when the pilot ends.
3. Open the Rakazo web app and sign in. Use the same browser profile and a same-site hostname for both apps so the session cookie can travel. For local development use 127.0.0.1 for both, with distinct ports.
4. From the fork root, start T3 with the Rakazo web **origin**, without a path or trailing slash. Set `VITE_RAKAZO_API_ORIGIN` separately when using the Rakazo Vite development server. Its preflight response omits the credential header. For a single origin that handles credentialed requests directly, omit the API override. Use HTTPS except on loopback.

```sh
VITE_RAKAZO_ORIGIN=http://127.0.0.1:5173 VITE_RAKAZO_API_ORIGIN=http://127.0.0.1:3100 pnpm exec vp run dev
```

5. Open the local web URL the T3 development runner prints, pair with that T3 instance, and choose **Rakazo projects**. Check that the actual browser origin matches the one authorized in step 2. The runner may choose another port. Serving a built app requires setting the same variable at build time.

## Import a repository

**Repositories** lists each repository the Rakazo server authorizes for the workspace that has no open project there, with its branch. **Import…** opens the change in place: the workspace, the desktop account and the project with its branch. **Cancel** or Escape changes nothing. **Import project** saves it and opens it. Rakazo pins the branch head at that moment, and the project shows that commit next to its branch. Importing starts no task and assigns no bot.

An archived project appears as **Restore…** with its saved name, branch and pinned commit. Restoring keeps that base. Archiving stays in Rakazo.

Rakazo keeps one project per repository in a workspace, so **Try again** after an unanswered request opens the project the first request saved. Switching workspace, signing out or losing access drops an unfinished import, and a later reply is ignored. A refused import re-reads the list.

## Verify the connection

Choose a task, open it in Rakazo, and run a check there. The T3 pane should update on the project signal. When a patch is replaced, its old results stay off the replacement. Refresh reconnects the stream after an interruption. A failed read clears the old task content. If sign-in fails, verify Projects access and the selected browser profile.

The workspace roster includes visible bots even when the selected project has no tasks. Select a bot to open its chat in Rakazo, or use **Open project** to start work there. The bot status covers the workspace. Task counts apply only to the selected project. Every read and the notification stream name the chosen workspace with `x-rakazo-space-id`. If its membership ends, the panel returns to the session's own workspace. Links open the Rakazo web app in the browser's own workspace selection, which T3 does not set.

The panel reads the workspace list with its bot roster, the authorized repositories, project lists, task lists, the selected task and the notification stream. It re-reads the authorized repositories only on a projects signal or a reconnect, because listing them inspects each checkout. Its only write is a confirmed import or restore. It never copies a browser credential to the T3 server, sends a patch into a model prompt or modifies project work. The notification endpoint is shared across the space. The connector discards unrelated frames. Keep approval, recovery and branch creation in Rakazo.

Unset `VITE_RAKAZO_ORIGIN` and restart or rebuild to restore the standard home screen. This leaves all tasks and threads in place.
