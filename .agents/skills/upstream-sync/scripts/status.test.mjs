import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it, onTestFinished } from "vite-plus/test";

const script = NodePath.join(import.meta.dirname, "status.mjs");

/** A fork and upstream that share one commit, plus a stand-in `gh` that answers from files. */
function fixture() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-"));
  onTestFinished(() => NodeFS.rmSync(root, { recursive: true, force: true }));
  const at = (...parts) => NodePath.join(root, ...parts);
  const env = {
    PATH: `${at("bin")}:${process.env.PATH}`,
    HOME: at("home"),
    XDG_CACHE_HOME: at("cache"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  };
  const git = (repository, ...args) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: at(repository),
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  const commit = (repository, files, message) => {
    for (const [name, text] of Object.entries(files)) {
      NodeFS.mkdirSync(NodePath.dirname(at(repository, name)), { recursive: true });
      NodeFS.writeFileSync(at(repository, name), text);
    }
    git(repository, "add", "-A");
    git(repository, "commit", "-qm", message);
    return git(repository, "rev-parse", "HEAD");
  };
  const github = (state) => {
    NodeFS.writeFileSync(at("run.json"), JSON.stringify([{ conclusion: state.ci ?? "success" }]));
    NodeFS.writeFileSync(at("pr.json"), JSON.stringify(state.pullRequests ?? []));
  };
  const install = (version) => {
    NodeFS.mkdirSync(at("home/.t3/userdata"), { recursive: true });
    const runtime = at("home/.t3/userdata/server-runtime.json");
    NodeFS.writeFileSync(runtime, JSON.stringify({ serverVersion: version }));
  };
  for (const directory of ["bin", "home", "upstream"]) NodeFS.mkdirSync(at(directory));
  NodeFS.writeFileSync(at("bin/gh"), `#!/bin/sh\ncat "${root}/$1.json"\n`, { mode: 0o755 });
  github({});

  const catalog = "app/i18n/translations/de.json";
  git("upstream", "init", "-q", "-b", "main");
  const start = { ported: "old\n", policy: "old\n", shared: "old\n", [catalog]: "{}\n" };
  commit("upstream", start, "base");
  git(".", "clone", "-q", at("upstream"), at("fork"));
  const fix = commit("upstream", { ported: "new\n" }, "fix (#7)");
  git("upstream", "tag", "v1.9.0");
  commit("upstream", { shared: "up\n", policy: "up\n", [catalog]: '{"a":1}\n' }, "more (#8)");
  commit(
    "upstream",
    { "db/2_up/migration.sql": 'ALTER TABLE "t" DROP CONSTRAINT "t_owner";' },
    "sql",
  );
  git("upstream", "tag", "-a", "v1.10.0", "-m", "annotated");
  git("upstream", "tag", "v2.0.0-beta.1");
  const port = { ported: "adapted\n", policy: "fork rule\n" };
  commit("fork", port, `port\n\nBackport up/stream#7 (${fix}).`);
  commit("fork", { shared: "ours\n", [catalog]: '{"b":1}\n' }, "fork work");
  const ourSql = 'ALTER TABLE "t" ADD CONSTRAINT "t_owner" CHECK (true);';
  commit("fork", { "db/1_fork/migration.sql": ourSql }, "fork sql");
  git(".", "clone", "-q", at("fork"), at("checkout"));

  const config = {
    name: "demo",
    checkout: at("checkout"),
    origin: `file://${at("fork")}`,
    upstream: `file://${at("upstream")}`,
    branch: "main",
    target: "newest-release",
    delivery: "pull-request",
    ciWorkflow: "ci.yml",
    historySince: "2020-01-01",
    backportMarker: "^Backport up/stream#\\d+ \\(([0-9a-f]{40})\\)",
    migrations: "db/",
  };
  const status = (overrides = {}) => {
    NodeFS.writeFileSync(at("forks.json"), JSON.stringify([{ ...config, ...overrides }]));
    const args = [script, "--config", at("forks.json")];
    const result = NodeChildProcess.spawnSync(process.execPath, args, { env, encoding: "utf8" });
    return { exit: result.status, report: JSON.parse(result.stdout)[0] };
  };
  return { git, commit, github, install, status };
}

const syncPullRequest = (state, overrides = {}) => ({
  number: 1,
  state,
  url: "https://example.invalid/1",
  headRefName: "sync/v1.10.0",
  headRefOid: "0".repeat(40),
  baseRefName: "main",
  isCrossRepository: false,
  ...overrides,
});

it("sorts what a due sync needs and turns current only after a real merge", () => {
  const { git, github, status } = fixture();
  const due = status();
  expect(due.exit).toBe(0);
  expect(due.report).toMatchObject({
    state: "due",
    target: "v1.10.0",
    blockers: [],
    conflicts: {
      catalog: ["app/i18n/translations/de.json"],
      lockfile: [],
      backport: ["ported"],
      // The port commit also changed `policy`, which no upstream fix explains.
      source: ["policy", "shared"],
    },
    migrationClashes: { redefined: ["constraint t_owner"], sharedTables: ["table t"] },
  });

  git("fork", "fetch", "-q", "origin", "--tags");
  git("fork", "merge", "-q", "-X", "theirs", "-m", "sync", "v1.10.0");
  github({ pullRequests: [syncPullRequest("MERGED")] });
  expect(status().report).toMatchObject({ state: "current", blockers: [] });
});

it("keeps blocking on a squashed sync, red CI and commits that were never pushed", () => {
  const { git, commit, github, status } = fixture();
  git("fork", "fetch", "-q", "origin", "--tags");
  git("fork", "merge", "-q", "--squash", "-X", "theirs", "v1.10.0");
  git("fork", "commit", "-qm", "sync (squashed)");
  commit("checkout", { note: "only here\n" }, "local work");
  git("checkout", "update-ref", "refs/remotes/origin/stale", "HEAD");
  commit("upstream", { later: "next\n" }, "next (#9)");
  git("upstream", "tag", "v1.11.0");
  github({ ci: "failure", pullRequests: [syncPullRequest("MERGED")] });
  const { report } = status();
  expect(report).toMatchObject({ state: "due", target: "v1.11.0" });
  expect(report.blockers).toEqual([
    expect.stringContaining("squashed"),
    "CI on main is failure",
    "1 commits on local main were never pushed",
  ]);
});

it("finds an open sync PR only on this fork and base", () => {
  const { github, status } = fixture();
  const lookalikes = [{ baseRefName: "other" }, { isCrossRepository: true }];
  github({ pullRequests: lookalikes.map((change) => syncPullRequest("OPEN", change)) });
  expect(status().report.state).toBe("due");
  github({ ci: "failure", pullRequests: [syncPullRequest("OPEN")] });
  expect(status().report).toMatchObject({ state: "open", blockers: ["CI on main is failure"] });
});

it("follows the installed T3 version, including a rollback", () => {
  const { git, install, status } = fixture();
  const overrides = { branch: "desktop-", target: "installed-t3", delivery: "release-branch" };
  git("fork", "branch", "desktop-1.9.0");
  install("1.10.0");
  expect(status(overrides).report).toMatchObject({ state: "due", branch: "desktop-1.9.0" });
  git("fork", "branch", "-m", "desktop-1.9.0", "desktop-1.10.0");
  install("1.9.0");
  expect(status(overrides)).toMatchObject({ exit: 1, report: { state: "unknown" } });
  install("3.0.0");
  expect(status(overrides).report.blockers).toEqual([expect.stringContaining("no release tag")]);
});

it("reports unknown and fails when upstream cannot be reached", () => {
  const { status } = fixture();
  const unreachable = status({ upstream: "file:///nonexistent" });
  expect(unreachable).toMatchObject({ exit: 1, report: { state: "unknown" } });
});
