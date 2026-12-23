# Rakazo fork

**Target.** The newest upstream release tag, from `https://github.com/elie222/rakazo.git`.

**Sync branch.** `sync/<tag>`, based on `origin/main`. The status check finds the PR by this name.

**Setup.** `pnpm install --frozen-lockfile`, or without the flag after a lockfile conflict. Another checkout may be running the app, so use disposable databases.

**Generated baselines.** For `scripts/checks/ratchets/*.baseline.json`, start from upstream's file, add back entries for files only the fork has, and run `node scripts/checks/ratchets.mjs --tighten <rule>`. If a merged file is then over its count, fix the file. Raising the count needs the user.

**Migrations.** Upstream migrations can sort before ours, so they run in a different order on an existing fork database than on a new one. Apply the merged set with `pnpm --filter @rakazo/db migrate` to a new disposable database and to one first migrated at `forkSha`. Matching schemas are not enough, since both can lose the same fork rule. On each, create one row of every kind the fork's migrations added, including a Projects task thread. Repair a clash with a new fork migration that sorts last and allows both sides' cases. Never edit a migration that has been released.

**Gates.** Run them on the final commit, again after any later edit: `pnpm checks`, `pnpm lint`, `pnpm check`, `pnpm build && node scripts/checks/bundle-size.mjs`, the migration test above, and the tests covering the resolved files. CI on the PR runs the full suites.

**Apps we do not ship.** T3 Code is the frontend, so the fork uses neither the mobile nor the desktop app. When you run the whole unit suite, name the folders we use: `pnpm exec vitest run apps/api apps/cli apps/web apps/worker packages`. An `--exclude` does not reach every Vitest project. Resolve conflicts in `apps/mobile` and `apps/desktop` by the usual rules and keep both in `pnpm check`, because they share code with the server. A failing test that covers only those two apps does not block the PR, so name it in the report. Keep testing `apps/web`, which T3 still opens for model connections, archiving, undo and recovery.

These workflows are turned off in the fork's GitHub settings: `mobile-ios-simulator`, `desktop-macos-screenshot`, `mobile-android-screenshots`, `release-mobile`, `release-google-play`, `release-android-apk` and `release-desktop`. Turn others off there too, with the user's approval. An edit to a workflow file conflicts in later syncs. In `ci.yml`, the fork runs the `native-computer` job only on `windows-latest`, because GitHub twice had no macOS machine for it. Keep that line when a release conflicts with it.

**Delivery.** Open a PR against `main` with `--repo gibbonmi/rakazo` and the body format in `AGENTS.md`. State in it that it needs a merge commit. A squash or rebase drops upstream's history, so every later sync would meet the same conflicts again. List the workflow files the release changes, because they need the user's review. Then follow the repository's `pr-watch` skill.

The `PR metadata` check rejects a release sync from a personal account, because releases change `CHANGELOG.md` and the `messages.po` catalogs. Report that failure as it is and leave the check alone.

## Urgent backports

Use `.agents/skills/upstream-backports/SKILL.md` in the Rakazo checkout. Its `Backport elie222/rakazo#…` lines are how the status check recognizes a port.
