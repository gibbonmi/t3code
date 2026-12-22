#!/usr/bin/env node
// Reports what each fork needs to match its upstream release, as JSON. Read-only: it works in
// its own cached clones and never writes to a checkout or a remote.
// Usage: status.mjs [fork] [--config forks.json]
// Exits 1 when any fork could not be checked, so a failed check never reads as "current".
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const REPO = NodePath.resolve(import.meta.dirname, "../../../..");
const FAIL_WHEN_STALLED = ["-c", "http.lowSpeedLimit=20000", "-c", "http.lowSpeedTime=60"];
const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;
const SYNC_BRANCH = "sync/";

const run = (command, args, options = {}) =>
  NodeChildProcess.execFileSync(command, args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    timeout: 180_000,
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trimEnd();
const lines = (text) => text.split("\n").filter(Boolean);

const versionOf = (name) =>
  name
    .match(/(\d+)\.(\d+)\.(\d+)/)
    .slice(1)
    .map(Number);
const byVersion = (left, right) => {
  const [a, b] = [versionOf(left), versionOf(right)];
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
};

/** Name to commit, straight from the remote. Annotated tags resolve to the commit they mark. */
function remoteRefs(url, kind) {
  const refs = new Map();
  for (const line of lines(run("git", [...FAIL_WHEN_STALLED, "ls-remote", `--${kind}`, url]))) {
    const [sha, ref] = line.split("\t");
    refs.set(ref.replace(/^refs\/(heads|tags)\//, "").replace(/\^\{\}$/, ""), sha);
  }
  return refs;
}

function installedVersion() {
  const runtime = NodePath.join(NodeOS.homedir(), ".t3/userdata/server-runtime.json");
  return JSON.parse(NodeFS.readFileSync(runtime, "utf8")).serverVersion;
}

/** Which fork branch to update and which release it should contain. */
function choose(fork, heads, tags) {
  if (fork.target === "newest-release") {
    if (!heads.has(fork.branch)) throw new Error(`Error: origin has no ${fork.branch} branch.`);
    const releases = [...tags.keys()].filter((tag) => RELEASE_TAG.test(tag)).toSorted(byVersion);
    if (releases.length === 0) throw new Error("Error: upstream has no release tag.");
    return { branch: fork.branch, tag: releases.at(-1), blockers: [] };
  }
  const version = installedVersion();
  const tag = `v${version}`;
  if (!tags.has(tag)) throw new Error(`Error: the installed T3 server ${tag} has no release tag.`);
  const releaseBranches = [...heads.keys()]
    .filter((name) => name.startsWith(fork.branch))
    .filter((name) => RELEASE_TAG.test(`v${name.slice(fork.branch.length)}`))
    .toSorted(byVersion);
  const newer = releaseBranches.filter((name) => byVersion(name, version) > 0);
  const blockers = newer.map((name) => `${name} is newer than the installed T3 server ${version}`);
  const exact = `${fork.branch}${version}`;
  const branch = heads.has(exact)
    ? exact
    : releaseBranches.filter((name) => byVersion(name, version) <= 0).at(-1);
  if (!branch) throw new Error(`Error: no fork branch is at or below ${version}.`);
  return { branch, tag, blockers };
}

function openCache(fork, branch, tag) {
  const root = process.env.XDG_CACHE_HOME ?? NodePath.join(NodeOS.homedir(), ".cache");
  const directory = NodePath.join(root, "upstream-sync", `${fork.name}.git`);
  const isNew = !NodeFS.existsSync(NodePath.join(directory, "HEAD"));
  if (isNew) run("git", ["init", "--quiet", "--bare", directory]);
  const git = (...args) => run("git", args, { cwd: directory });
  const depth =
    git("for-each-ref", "refs/sync/fork").length === 0
      ? [`--shallow-since=${fork.historySince}`]
      : [];
  const fetch = (url, from, to) =>
    git(
      ...FAIL_WHEN_STALLED,
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-write-fetch-head",
      ...depth,
      url,
      `+${from}:${to}`,
    );
  fetch(fork.upstream, `refs/tags/${tag}`, "refs/sync/target");
  fetch(fork.origin, `refs/heads/${branch}`, "refs/sync/fork");
  return {
    git,
    fork: git("rev-parse", "refs/sync/fork"),
    target: git("rev-parse", "refs/sync/target^{commit}"),
  };
}

/** True when `tip` has `sha` in its history. A commit the cache never fetched is not in it. */
function contains(git, sha, tip) {
  try {
    git("merge-base", "--is-ancestor", sha, tip);
    return true;
  } catch (error) {
    if (error.status === 1 || /not a valid|bad object/i.test(error.stderr)) return false;
    throw error;
  }
}

function conflictFiles(git, fork, target) {
  const args = ["merge-tree", "--write-tree", "--name-only", "--no-messages", fork, target];
  try {
    git(...args);
    return [];
  } catch (error) {
    if (error.status !== 1) throw error;
    return [...new Set(lines(error.stdout).slice(1))];
  }
}

/** Files changed by the upstream commits that a fork commit says it ports. */
function portedFiles(cache, marker, sha) {
  const files = new Set();
  for (const [, original] of cache.git("log", "-1", "--format=%B", sha).matchAll(marker)) {
    if (!contains(cache.git, original, cache.target)) return new Set();
    const changed = cache.git("diff", "--name-only", `${original}^1`, original);
    for (const file of lines(changed)) files.add(file);
  }
  return files;
}

/** Sorts each conflicted file by the way it is resolved. `source` is the pile that needs judgment. */
function classifyConflicts(fork, cache, base, files) {
  const marker = new RegExp(fork.backportMarker, "gm");
  const kinds = { catalog: [], lockfile: [], backport: [], source: [] };
  for (const file of files) {
    if (/\/i18n\/translations\/[^/]+\.json$/.test(file)) kinds.catalog.push(file);
    else if (NodePath.basename(file) === "pnpm-lock.yaml") kinds.lockfile.push(file);
    else {
      const commits = lines(
        cache.git(
          "log",
          "--first-parent",
          "-m",
          "--format=%H",
          `${base}..${cache.fork}`,
          "--",
          file,
        ),
      );
      const portedOnly = commits.every((sha) => portedFiles(cache, marker, sha).has(file));
      kinds[commits.length > 0 && portedOnly ? "backport" : "source"].push(file);
    }
  }
  return kinds;
}

/** Commits on the local branch that no branch on origin has. */
function localOnlyCommits(fork, cache, branch, heads) {
  const checkout = NodePath.resolve(REPO, fork.checkout);
  const local = (args, options) => run("git", args, { cwd: checkout, ...options });
  const has = (ref) => lines(local(["for-each-ref", "--format=%(refname)", ref])).length > 0;
  if (!has(`refs/heads/${branch}`)) return [];
  const tracked = `refs/remotes/origin/${branch}`;
  const excluded = [...heads.values(), ...(has(tracked) ? [tracked] : [])].map((ref) => `^${ref}`);
  const missing = local(["log", "--format=%H %s", "--ignore-missing", "--stdin"], {
    input: [`refs/heads/${branch}`, ...excluded].join("\n"),
    stdio: ["pipe", "pipe", "pipe"],
  });
  const published = new Set(lines(cache.git("rev-list", cache.fork)));
  return lines(missing).filter((line) => !published.has(line.slice(0, 40)));
}

/** Database objects that new migrations on both sides define. Git sees no conflict in these. */
function migrationClashes(fork, cache, base) {
  const added = (tip) =>
    lines(cache.git("diff", "--name-only", "--diff-filter=A", base, tip, "--", fork.migrations));
  const [ours, theirs] = [added(cache.fork), added(cache.target)];
  const objects = (tip, files) => {
    const names = new Set();
    for (const file of files) {
      const sql = cache.git("show", `${tip}:${file}`);
      const named =
        /\b(CONSTRAINT|POLICY|TRIGGER|FUNCTION|INDEX|VIEW)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?"?(\w+)"?/gi;
      for (const [, kind, name] of sql.matchAll(named)) names.add(`${kind.toLowerCase()} ${name}`);
      for (const [, table] of sql.matchAll(/\bALTER\s+TABLE\s+(?:ONLY\s+)?"?(\w+)"?/gi)) {
        names.add(`table ${table}`);
      }
    }
    return names;
  };
  const upstream = objects(
    cache.target,
    theirs.filter((file) => !ours.includes(file)),
  );
  const shared = [
    ...objects(
      cache.fork,
      ours.filter((file) => !theirs.includes(file)),
    ),
  ]
    .filter((name) => upstream.has(name))
    .toSorted();
  return {
    redefined: shared.filter((name) => !name.startsWith("table ")),
    sharedTables: shared.filter((name) => name.startsWith("table ")),
  };
}

function ciState(fork, gh, tip) {
  if (!fork.ciWorkflow) return null;
  const [latest] = gh(
    "run",
    "list",
    "--workflow",
    fork.ciWorkflow,
    "--commit",
    tip,
    "--event",
    "push",
    "--limit",
    "1",
    "--json",
    "status,conclusion",
  );
  return latest?.conclusion || latest?.status || "missing";
}

function syncPullRequests(fork, gh) {
  if (fork.delivery !== "pull-request") return [];
  const fields = "number,state,url,headRefName,headRefOid,baseRefName,isCrossRepository";
  return gh("pr", "list", "--state", "all", "--limit", "200", "--json", fields).filter(
    (pr) =>
      !pr.isCrossRepository &&
      pr.baseRefName === fork.branch &&
      pr.headRefName.startsWith(SYNC_BRANCH),
  );
}

function inspect(fork) {
  const heads = remoteRefs(fork.origin, "heads");
  const tags = remoteRefs(fork.upstream, "tags");
  const { branch, tag, blockers } = choose(fork, heads, tags);
  const cache = openCache(fork, branch, tag);
  const { git } = cache;
  const base = git("merge-base", cache.fork, cache.target);
  const repository = fork.origin.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  const gh = (...args) => JSON.parse(run("gh", [...args, "--repo", repository]));
  const ci = ciState(fork, gh, cache.fork);
  const pullRequests = syncPullRequests(fork, gh);
  const open = pullRequests.filter((pr) => pr.state === "OPEN");

  for (const pr of pullRequests.filter((candidate) => candidate.state === "MERGED")) {
    const merged = tags.get(pr.headRefName.slice(SYNC_BRANCH.length));
    if (!merged || !contains(git, merged, cache.fork)) {
      blockers.push(`${pr.url} merged without upstream's history, so it was squashed or rebased`);
    }
  }
  if (open.length > 1) blockers.push(`${open.length} sync PRs are open`);
  if (ci !== null && ci !== "success") blockers.push(`CI on ${branch} is ${ci}`);
  const localOnly = localOnlyCommits(fork, cache, branch, heads);
  if (localOnly.length > 0) {
    blockers.push(`${localOnly.length} commits on local ${branch} were never pushed`);
  }

  const isCurrent = contains(git, cache.target, cache.fork);
  const report = {
    fork: fork.name,
    state: open.length > 0 ? "open" : isCurrent ? "current" : "due",
    branch,
    target: tag,
    forkSha: cache.fork,
    targetSha: cache.target,
    base,
    openPullRequests: open.map((pr) => ({
      url: pr.url,
      branch: pr.headRefName,
      head: pr.headRefOid,
    })),
    ci,
    blockers,
    localOnly,
  };
  if (isCurrent) return report;
  const conflicts = classifyConflicts(
    fork,
    cache,
    base,
    conflictFiles(git, cache.fork, cache.target),
  );
  return {
    ...report,
    behind: Number(git("rev-list", "--count", "--first-parent", `${cache.fork}..${cache.target}`)),
    conflictCounts: Object.fromEntries(
      Object.entries(conflicts).map(([kind, files]) => [kind, files.length]),
    ),
    conflicts,
    migrationClashes: fork.migrations && migrationClashes(fork, cache, base),
  };
}

const { values, positionals } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    config: { type: "string", default: NodePath.join(import.meta.dirname, "forks.json") },
  },
});
const forks = JSON.parse(NodeFS.readFileSync(values.config, "utf8")).filter(
  (fork) => positionals.length === 0 || positionals.includes(fork.name),
);
if (forks.length === 0) {
  console.error(`No fork named ${positionals.join(", ")}.`);
  process.exit(2);
}
const reports = forks.map((fork) => {
  try {
    return inspect(fork);
  } catch (error) {
    const output = lines(String(error.stderr || error.message));
    const reason = output.find((line) => /error|fatal/i.test(line)) ?? output[0];
    return { fork: fork.name, state: "unknown", blockers: [reason] };
  }
});
console.log(JSON.stringify(reports, null, 2));
if (reports.some((report) => report.state === "unknown")) process.exitCode = 1;
