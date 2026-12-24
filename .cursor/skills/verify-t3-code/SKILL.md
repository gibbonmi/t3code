---
name: verify-t3-code
description: "Verify T3 Code web behavior in the built-in Browser panel. Use for project, chat and settings changes or reproducing a user journey on a clean local server."
---

# Verify T3 Code

Read [the map](features/README.md) and the matching journey. This exercises the web renderer shared with desktop. Electron shell behavior, remote connections and native mobile need separate proof. See [test-t3-app](../../../.agents/skills/test-t3-app/SKILL.md) and [test-t3-mobile](../../../.agents/skills/test-t3-mobile/SKILL.md).

## Launch

From the checkout root with the repo's Node and pnpm versions, wait for any live setup PID in `.t3/setup-running`. Use the installed `vp` or put `node_modules/.bin` on PATH. Run `vp i` when no setup marker exists. Keep a terminal with a PTY for the foreground command.

```bash
export PATH="$PWD/node_modules/.bin:$PATH"
run=$(mktemp -d /tmp/verify-t3-code.XXXXXXXX) || exit 1
echo "$run"
mkdir "$run/proof"
git rev-parse HEAD > "$run/proof/revision"
vp run dev --home-dir "$run/state" --no-seed >"$run/dev.log" 2>&1
```

Retain the printed path as `run` in a second shell. Keep one run per checkout. Never set VITE_HTTP_URL or VITE_WS_URL, pass --share, or use live userdata. The runner chooses ports and migrates the fresh database. Read the dev-runner line with baseDir and webPort, then wait for pairingUrl in the private log. Run Doctor before pairing.

## Doctor

In the second shell, run this read-only check. Require the printed owner PID and ports to match this launch and the environment IDs to agree. Repeat on any unexpected page or disconnect. Stop on mismatch.

```bash
cat "$run/state/userdata/dev-runner-owner.txt"
web=$(sed -nE 's/.*webPort=([0-9]+) .*/\1/p' "$run/dev.log" | head -1)
origin="http://127.0.0.1:$web"
curl -fsS "$origin/.well-known/t3/environment" | node -e '
const fs = require("node:fs")
const env = JSON.parse(fs.readFileSync(0,"utf8"))
if (!env.environmentId || env.environmentId !== fs.readFileSync(process.argv[1],"utf8").trim()) process.exit(1)
console.log("Matched environment", env.serverVersion, env.databaseMigration)
' "$run/state/userdata/environment-id"
```

## Drive

Call preview_status, then preview_open with a new incognito tab (`reuseExistingTab=false`, `profileId=incognito`) at the origin. Keep its tabId. Use preview_navigate once with the complete private pairingUrl. Keep its exact host for all routes. If expired, run `node apps/server/src/bin.ts pair --base-dir "$run/state"` and use the fresh token on the pairing screen. Never publish the URL.

Wait through the splash for Welcome. Leave project discovery alone, uncheck usage stats if checked and click Start. Require the New thread view and composer before proceeding. The default project can point at this checkout. Use only scratch folders for writes and Replay (dev) for turns. Use preview_snapshot and preview_act with fresh `aria-ref=` locators after every navigation or snapshot. Follow every listed entry for the chosen feature. If blocked, record the step and missing precondition.

## Evidence

Under `$run/proof` keep the revision, doctor result, route, actions, expected and observed outcomes. Copy PNGs from preview_snapshot with save=true before closing. Keep relevant accessible names and values before and after each action. Confirm persistence through a reload or another user view. Exclude private URLs, console dumps and credentials. Use real controls. Only substitute at existing provider boundaries. For a dry run independently compare files, refs and network activity.

## Cleanup

On success or failure close only your tab with t3_preview_close. Send Ctrl+C to the retained PTY, await exit and check with `ss -H -ltnp` that the original listeners are gone. Never kill by pattern. If a listener remains, verify its PID and checkout against the launch before stopping it per AGENTS.md. After shutdown remove only the private log and scratch state. Confirm the evidence survives.

```bash
case "$run" in /tmp/verify-t3-code.????????) rm -rf -- "$run/state" "$run/dev.log" ;; esac
ls -l "$run/proof"
```

## Helpers

No extra scripts. The dev runner and Browser panel supply the harness.
