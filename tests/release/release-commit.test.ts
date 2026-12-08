import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

interface ReleaseDecision {
  proceed: boolean;
  stale: boolean;
  changesetsSha: string | null;
  reason: string;
}

interface ReleaseResult {
  exitCode: number;
  output: string;
  reason: string;
}

const { decideReleaseCommit, isCommitSha, readReleaseShas, releaseCommitResult } = createRequire(
  import.meta.url,
)("../../scripts/release-commit.mjs") as {
  decideReleaseCommit: (input: {
    triggeringSha: string;
    checkoutSha: string;
    remoteMainSha: string;
    changesetsSha: string;
  }) => ReleaseDecision;
  isCommitSha: (value: string) => boolean;
  readReleaseShas: (
    execFile: (
      file: string,
      args: string[],
      options?: { encoding?: string; stdio?: string },
    ) => string,
  ) => { remoteMainSha: string; checkoutSha: string };
  releaseCommitResult: (decision: ReleaseDecision) => ReleaseResult;
};

const root = fileURLToPath(new URL("../..", import.meta.url));
const pr52 = "fe888f71d0ab899ee64a4efcd83774b6529b7a21";
const pr53 = "a9a009cc7d40f2d08f32ef7ccf46de0de969f809";
const later = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

describe("CI release commit", () => {
  it("skips the stale run that reset the release branch onto SDK 0.5.0", () => {
    const decision = decideReleaseCommit({
      triggeringSha: pr52,
      checkoutSha: pr52,
      remoteMainSha: pr53,
      changesetsSha: pr53,
    });
    const result = releaseCommitResult(decision);
    expect(decision.proceed).toBe(false);
    expect(decision.stale).toBe(true);
    expect(decision.changesetsSha).toBeNull();
    expect(decision.reason).toContain(pr52);
    expect(decision.reason).toContain(pr53);
    expect(result.exitCode).toBe(0);
    expect(result.output).toBe("proceed=false\n");
  });

  it("skips when Changesets would reset away from the CI commit that is still main", () => {
    const decision = decideReleaseCommit({
      triggeringSha: pr52,
      checkoutSha: pr52.toUpperCase(),
      remoteMainSha: pr52,
      changesetsSha: pr53,
    });
    expect(decision.stale).toBe(true);
    expect(decision.proceed).toBe(false);
    expect(decision.reason).toContain("resets to");
    expect(decision.reason).toContain(pr53);
    expect(releaseCommitResult(decision).exitCode).toBe(0);
  });

  it("runs Changesets only when every SHA is the verified CI commit", () => {
    const decision = decideReleaseCommit({
      triggeringSha: pr53,
      checkoutSha: pr53,
      remoteMainSha: pr53,
      changesetsSha: pr53,
    });
    expect(decision).toMatchObject({
      proceed: true,
      stale: false,
      changesetsSha: pr53,
    });
    expect(releaseCommitResult(decision)).toMatchObject({
      exitCode: 0,
      output: "proceed=true\n",
    });
  });

  it("does not let a newer main tip replace the reset target after the check passes", () => {
    const verified = decideReleaseCommit({
      triggeringSha: pr53,
      checkoutSha: pr53,
      remoteMainSha: pr53,
      changesetsSha: pr53,
    });
    const moved = decideReleaseCommit({
      triggeringSha: pr53,
      checkoutSha: pr53,
      remoteMainSha: later,
      changesetsSha: pr53,
    });
    expect(verified.changesetsSha).toBe(pr53);
    expect(moved.proceed).toBe(false);
    expect(moved.stale).toBe(true);
    expect(moved.changesetsSha).toBeNull();
  });

  it("fails closed when the checkout or a SHA is not the CI commit", () => {
    const checkout = decideReleaseCommit({
      triggeringSha: pr53,
      checkoutSha: pr52,
      remoteMainSha: pr53,
      changesetsSha: pr53,
    });
    const missing = decideReleaseCommit({
      triggeringSha: "",
      checkoutSha: pr53,
      remoteMainSha: pr53,
      changesetsSha: pr53,
    });
    expect(checkout.stale).toBe(false);
    expect(missing.stale).toBe(false);
    expect(releaseCommitResult(checkout).exitCode).toBe(1);
    expect(releaseCommitResult(missing).exitCode).toBe(1);
    expect(releaseCommitResult(missing).output).toBe("proceed=false\n");
    expect(isCommitSha("a9a009c")).toBe(false);
  });

  it("fetches origin/main before reading the checkout", () => {
    const calls: string[][] = [];
    const shas = readReleaseShas((file, args) => {
      calls.push([file, ...args]);
      if (args[0] === "rev-parse" && args[1] === "origin/main") return `${pr53}\n`;
      if (args[0] === "rev-parse" && args[1] === "HEAD") return `${pr52}\n`;
      return "";
    });
    expect(calls).toEqual([
      ["git", "fetch", "origin", "+refs/heads/main:refs/remotes/origin/main"],
      ["git", "rev-parse", "origin/main"],
      ["git", "rev-parse", "HEAD"],
    ]);
    expect(shas).toEqual({ remoteMainSha: pr53, checkoutSha: pr52 });
  });

  it("rejects a fetch that does not resolve to a commit", () => {
    expect(() =>
      readReleaseShas((_file, args) => (args[0] === "rev-parse" ? "main\n" : "")),
    ).toThrow(/origin\/main/);
  });

  it("keeps the release workflow behind successful CI and ahead of Changesets", () => {
    const release = readFileSync(join(root, ".github/workflows/release.yml"), "utf8");
    const install = release.indexOf("pnpm install --frozen-lockfile");
    const check = release.indexOf("id: release-commit");
    const changesets = release.indexOf("id: changesets");
    const publicJob = release.indexOf("public-sdk-releases:");
    expect(install).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(install);
    expect(changesets).toBeGreaterThan(check);
    expect(publicJob).toBeGreaterThan(changesets);

    const freshness = release.slice(check, changesets);
    expect(freshness).toContain("node scripts/release-commit.mjs");
    expect(freshness).toContain("TRIGGER_SHA: ${{ github.event.workflow_run.head_sha }}");
    expect(freshness).toContain("WORKFLOW_SHA: ${{ github.sha }}");
    expect(freshness).not.toContain("pnpm release");

    const publish = release.slice(changesets, publicJob);
    expect(publish).toContain("if: steps.release-commit.outputs.proceed == 'true'");
    expect(publish).toContain("changesets/action@v1");
    expect(publish).toContain("publish: pnpm release");
    expect(publish).toContain("version: pnpm version-packages");
    expect(publish).toContain("createGithubReleases: false");

    expect(release).toContain("group: npm-release");
    expect(release).toContain("cancel-in-progress: false");
    expect(release).toContain(
      "if: github.event_name == 'workflow_run' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push'",
    );
    expect(release).toContain("ref: ${{ github.event.workflow_run.head_sha }}");
    const releaseJob = release.slice(release.indexOf("jobs:"), publicJob);
    expect(releaseJob).not.toContain("workflow_dispatch");
    const manual = release.slice(publicJob);
    expect(manual).toContain("workflow_dispatch");
    expect(manual).toContain("node scripts/public-sdk-releases.mjs");
    expect(manual).not.toContain("release-commit");
    expect(manual).not.toContain("pnpm release");
  });
});
