import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

// CI checks out github.event.workflow_run.head_sha. changesets/action@v1
// then ignores that tree: it reads changesets from the checkout, and
// prepareBranch runs `git reset --hard` to github.context.sha
// (changesets/action src/git.ts). On workflow_run, github.sha is the
// default-branch tip from when this workflow was queued, not the CI commit.
// Run 48075058370 checked out fe888f7 (SDK 0.4.1 plus a changeset) and reset
// to a9a009c (SDK 0.5.0, changesets already consumed), then opened an empty
// changeset-release/main pull request.
//
// Proceed only when the checkout, the CI commit, the live origin/main tip,
// and github.sha are the same commit. github.sha does not change during the
// job, and Changesets resets to that SHA rather than fetching main again, so
// a later push cannot retarget the reset. A push after this check and before
// the action starts can still leave main ahead of the verified commit. The
// action then versions or publishes that commit, which is the tree CI
// passed, and the empty pull request cannot recur because the checkout and
// the reset target are the same tree. The check step sits immediately before
// the action so that window is only the step boundary.

const shaPattern = /^[0-9a-f]{40}$/;

export function normalizeSha(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isCommitSha(value) {
  return shaPattern.test(value);
}

function invalid(reason) {
  return { proceed: false, stale: false, changesetsSha: null, reason };
}

function skip(reason) {
  return { proceed: false, stale: true, changesetsSha: null, reason };
}

export function decideReleaseCommit({ triggeringSha, checkoutSha, remoteMainSha, changesetsSha }) {
  const triggering = normalizeSha(triggeringSha);
  const checkout = normalizeSha(checkoutSha);
  const remoteMain = normalizeSha(remoteMainSha);
  const changesets = normalizeSha(changesetsSha);
  if (![triggering, checkout, remoteMain, changesets].every(isCommitSha)) {
    return invalid(
      "Release commit check needs the CI commit, the checkout, origin/main, and the Changesets reset SHA.",
    );
  }
  if (checkout !== triggering) {
    return invalid(
      `Checkout ${checkout} is not the CI commit ${triggering}. Refusing to run Changesets.`,
    );
  }
  if (triggering !== remoteMain) {
    return skip(
      `Skipping stale release. CI commit ${triggering} is not origin/main ${remoteMain}.`,
    );
  }
  if (changesets !== triggering) {
    return skip(
      `Skipping release. changesets/action resets to ${changesets}, which is not CI commit ${triggering}.`,
    );
  }
  return {
    proceed: true,
    stale: false,
    changesetsSha: changesets,
    reason: `CI commit ${triggering} is origin/main. Changesets will reset to that commit.`,
  };
}

export function releaseCommitResult(decision) {
  return {
    exitCode: decision.proceed || decision.stale ? 0 : 1,
    output: `proceed=${decision.proceed ? "true" : "false"}\n`,
    reason: `${decision.reason}\n`,
  };
}

export function readReleaseShas(execFile = execFileSync) {
  execFile("git", ["fetch", "origin", "+refs/heads/main:refs/remotes/origin/main"], {
    stdio: "inherit",
  });
  const remoteMainSha = String(
    execFile("git", ["rev-parse", "origin/main"], { encoding: "utf8" }),
  ).trim();
  const checkoutSha = String(execFile("git", ["rev-parse", "HEAD"], { encoding: "utf8" })).trim();
  if (!isCommitSha(remoteMainSha)) {
    throw new Error(`origin/main is not a commit SHA: ${remoteMainSha}`);
  }
  if (!isCommitSha(checkoutSha)) throw new Error(`HEAD is not a commit SHA: ${checkoutSha}`);
  return { remoteMainSha, checkoutSha };
}

function writeGithubOutput(output) {
  const path = process.env.GITHUB_OUTPUT;
  if (path) appendFileSync(path, output);
}

function main() {
  const { remoteMainSha, checkoutSha } = readReleaseShas();
  const decision = decideReleaseCommit({
    triggeringSha: process.env.TRIGGER_SHA ?? "",
    checkoutSha,
    remoteMainSha,
    changesetsSha: process.env.WORKFLOW_SHA ?? "",
  });
  const result = releaseCommitResult(decision);
  writeGithubOutput(result.output);
  process.stdout.write(result.reason);
  process.exit(result.exitCode);
}

if (process.argv[1]?.endsWith("release-commit.mjs")) main();
