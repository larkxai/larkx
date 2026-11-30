import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

interface PublicSdk {
  name: string;
  title: string;
  install: string;
  changelogPath: string;
  markLatest: boolean;
}

interface ReleasePlan {
  tag: string;
  title: string;
  body: string;
  markLatest: boolean;
}

const { planPublicSdkReleases, publicSdks, publishReleasePlan } = createRequire(import.meta.url)(
  "../../scripts/public-sdk-releases.mjs",
) as {
  publicSdks: PublicSdk[];
  planPublicSdkReleases: (
    published: Array<{ name: string; version: string }>,
    readChangelog: (sdk: PublicSdk) => string,
    sdks?: PublicSdk[],
  ) => ReleasePlan[];
  publishReleasePlan: (
    plan: ReleasePlan,
    run: (args: string[]) => { status: number; stdout: string; stderr: string },
  ) => void;
};

const root = fileURLToPath(new URL("../..", import.meta.url));
const reactNative = publicSdks[0];
if (!reactNative) throw new Error("missing @larkxai/react-native release config");

function readSdkChangelog(sdk: PublicSdk): string {
  return readFileSync(join(root, sdk.changelogPath), "utf8");
}

describe("public SDK GitHub releases", () => {
  it("keeps GitHub Releases on the React Native SDK", () => {
    expect(publicSdks.map((sdk) => sdk.name)).toEqual(["@larkxai/react-native"]);
    expect(reactNative.markLatest).toBe(true);
    expect(reactNative.install).toBe("npm install @larkxai/react-native");
  });

  it("plans a release only for an allowlisted public SDK", () => {
    const plans = planPublicSdkReleases(
      [
        { name: "@larkxai/telemetry", version: "0.1.2" },
        { name: "@larkxai/node", version: "0.1.2" },
        { name: "@larkxai/core", version: "0.1.2" },
        { name: "@larkxai/host", version: "0.1.2" },
        { name: "@larkxai/protocol", version: "0.1.2" },
        { name: "@larkxai/react-native", version: "0.4.1" },
      ],
      readSdkChangelog,
    );
    const plan = plans[0];
    expect(plans.map((item) => item.tag)).toEqual(["@larkxai/react-native@0.4.1"]);
    expect(plan?.title).toBe("LarkX React Native SDK v0.4.1");
    expect(plan?.markLatest).toBe(true);
    expect(plan?.body).toContain("Reject redirects in the React Native HTTP transport");
    expect(plan?.body).toContain("npm install @larkxai/react-native");
    expect(plan?.body).toContain("https://docs.larkx.ai");
    expect(plan?.body).toContain("https://larkx.ai");
    expect(plan?.body).toContain(
      "https://github.com/larkxai/larkx/blob/main/packages/react-native/CHANGELOG.md",
    );
    expect(plan?.body).toContain("## Bug fixes");
    expect(plan?.body).not.toContain("## New capabilities");
    expect(plan?.body).not.toContain("## Improvements");
    expect(plan?.body).not.toContain("## Breaking changes");
    expect(plan?.body).not.toContain("None recorded");
    expect(plan?.body).not.toContain("A2A protocol 1.0");
  });

  it("keeps a minor release on its changelog capabilities", () => {
    const plan = planPublicSdkReleases(
      [{ name: "@larkxai/react-native", version: "0.3.0" }],
      readSdkChangelog,
    )[0];
    expect(plan?.body).toContain("## New capabilities");
    expect(plan?.body).toContain(
      "A2A is the planned interoperability protocol and is not implemented",
    );
    expect(plan?.body).not.toContain("## Bug fixes");
    expect(plan?.body).not.toContain("None recorded");
  });

  it("keeps a future SDK off Latest unless that SDK is configured to take it", () => {
    const swift: PublicSdk = {
      name: "@larkxai/swift",
      title: "LarkX Swift SDK",
      install: "swift package add LarkX",
      changelogPath: reactNative.changelogPath,
      markLatest: false,
    };
    const plans = planPublicSdkReleases(
      [
        { name: "@larkxai/swift", version: "0.4.1" },
        { name: "@larkxai/react-native", version: "0.4.1" },
      ],
      readSdkChangelog,
      [reactNative, swift],
    );
    expect(plans.map((plan) => plan.tag)).toEqual([
      "@larkxai/swift@0.4.1",
      "@larkxai/react-native@0.4.1",
    ]);
    expect(plans[0]?.markLatest).toBe(false);
    expect(plans[1]?.markLatest).toBe(true);
    expect(plans[0]?.title).toBe("LarkX Swift SDK v0.4.1");
  });

  it("refuses two SDKs that would both claim Latest", () => {
    const other: PublicSdk = { ...reactNative, name: "@larkxai/kotlin", markLatest: true };
    expect(() =>
      planPublicSdkReleases(
        [{ name: "@larkxai/react-native", version: "0.4.1" }],
        readSdkChangelog,
        [reactNative, other],
      ),
    ).toThrow(/markLatest/);
  });

  it("marks only the highest React Native version as Latest", () => {
    const plans = planPublicSdkReleases(
      [
        { name: "@larkxai/react-native", version: "0.4.0" },
        { name: "@larkxai/react-native", version: "0.4.1" },
      ],
      readSdkChangelog,
    );
    expect(plans.find((plan) => plan.tag === "@larkxai/react-native@0.4.0")?.markLatest).toBe(
      false,
    );
    expect(plans.find((plan) => plan.tag === "@larkxai/react-native@0.4.1")?.markLatest).toBe(true);
    expect(plans.at(-1)?.tag).toBe("@larkxai/react-native@0.4.1");
  });

  it("refuses a public SDK release whose changelog section is missing", () => {
    expect(() =>
      planPublicSdkReleases(
        [{ name: "@larkxai/react-native", version: "9.9.9" }],
        readSdkChangelog,
      ),
    ).toThrow(/9\.9\.9/);
  });

  it("does not open a release when only internal packages were published", () => {
    expect(
      planPublicSdkReleases([{ name: "@larkxai/testing", version: "0.1.1" }], readSdkChangelog),
    ).toEqual([]);
  });

  it("creates a release on the existing tag and leaves Latest on the configured SDK", () => {
    const calls: string[][] = [];
    const run = (args: string[]) => {
      calls.push(args);
      return { status: args[1] === "view" ? 1 : 0, stdout: "", stderr: "" };
    };
    publishReleasePlan(
      {
        tag: "@larkxai/react-native@0.4.1",
        title: "LarkX React Native SDK v0.4.1",
        body: "notes",
        markLatest: true,
      },
      run,
    );
    publishReleasePlan(
      {
        tag: "@larkxai/swift@1.0.0",
        title: "LarkX Swift SDK v1.0.0",
        body: "notes",
        markLatest: false,
      },
      run,
    );
    const created = calls.filter((args) => args[1] === "create");
    expect(created[0]).toEqual(
      expect.arrayContaining(["create", "@larkxai/react-native@0.4.1", "--verify-tag", "--latest"]),
    );
    expect(created[0]).not.toContain("--latest=false");
    expect(created[1]).toEqual(
      expect.arrayContaining(["create", "@larkxai/swift@1.0.0", "--verify-tag", "--latest=false"]),
    );
    expect(created[1]).not.toContain("--latest");
  });

  it("creates GitHub Releases from the public SDK step, not for every package", () => {
    const release = readFileSync(join(root, ".github/workflows/release.yml"), "utf8");
    expect(release).toContain("createGithubReleases: false");
    expect(release).toContain("publish: pnpm release");
    expect(release).toContain('NPM_CONFIG_PROVENANCE: "true"');
    expect(release).toContain("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
    const publishJob = release.slice(0, release.indexOf("public-sdk-releases:"));
    const releaseJob = release.slice(release.indexOf("public-sdk-releases:"));
    expect(publishJob).not.toContain("public-sdk-releases.mjs");
    expect(publishJob).toContain("NPM_TOKEN:");
    expect(releaseJob).toContain("node scripts/public-sdk-releases.mjs");
    expect(releaseJob).toContain("GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
    expect(releaseJob).toContain("workflow_dispatch");
    expect(releaseJob).not.toContain("NPM_TOKEN");
    expect(releaseJob).not.toContain("pnpm release");
  });
});
