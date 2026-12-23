# T3 Code fork

**Target.** The release the installed T3 server runs, from `https://github.com/pingdotgg/t3code.git`, because the fork is served as a custom frontend for that app. A newer upstream release waits until the app updates.

**Sync branch.** `rakazo/desktop-<version>`, one per release, created from the previous one. [Keep your fork up to date](../../../../docs/user/custom-frontends.md#keep-your-fork-up-to-date) describes rebuilding and reloading. This fork merges into a new branch where that guide rebases, so catalog conflicts come up once and the old branch stays as the rollback. The fork's `main` holds only the roadmap and contributor guidance.

**History.** The main checkout can be a shallow clone. If `git merge-base` prints nothing there, fetch the release tag again with `--shallow-since` set to the day before `base` was committed. In a full clone that flag discards history, so check `git rev-parse --is-shallow-repository` first.

**After resolving catalogs.** Run `vp i`, then `vp run i18n:generate` in each app whose catalogs conflicted, then `vp fmt` on the catalogs. Where `vp` is not on `PATH`, use `pnpm exec vp`.

**Gates.** Pushing a sync branch runs no CI, so these are the only checks. Run them in the sync worktree.

- `vp run check:changed <target tag>`.
- `vp test run` on the files from `git ls-files | grep -iE 'rakazo.*\.test\.tsx?$'`.
- **Rakazo projects** opens in a real client through [test-t3-app](../../test-t3-app/SKILL.md), and ordinary T3 works with the integration off. Use isolated state, because a newer build migrates the database it opens.

**CI on the fork.** Upstream's jobs ask for Blacksmith runners. The fork has none, so such a job waits until GitHub gives up on it. In `ci.yml`, keep these fork choices when a release conflicts with them, and apply them to any job it adds:

- Every job runs on `ubuntu-24.04`, which is free for a public repository.
- The `test` job has 20 minutes, because that runner has half the cores.
- There is no `mobile_native_static_analysis` job. It needs a Mac, GitHub often has none free, and the fork does not change the mobile apps.

`mobile-fingerprint-check` and `relay-preview-cleanup` are turned off in the fork's GitHub settings for the same reason. The other workflows that name Blacksmith start only from a label, by hand or in upstream's repository. For each new or changed workflow, check that this still holds. Turn one off in the settings, with the user's approval, if it would start by itself.

**Delivery.** Push the new branch to `origin` once every gate has passed. From then on the status check calls this release `current`. Do not open a PR against the old branch, because it would show the whole upstream release. Report the branch. Switching the desktop app to the new build is always the user's step.
