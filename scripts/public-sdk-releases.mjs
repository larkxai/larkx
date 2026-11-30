import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// GitHub Releases are public SDK announcements. Registry publishes stay
// separate: an internal package can still be versioned and published without
// an entry here. Add a future Swift or Kotlin SDK as another object.
// GitHub has one Latest release per repository, so only one entry sets
// markLatest.
export const publicSdks = [
  {
    name: "@larkxai/react-native",
    title: "LarkX React Native SDK",
    install: "npm install @larkxai/react-native",
    changelogPath: "packages/react-native/CHANGELOG.md",
    markLatest: true,
  },
];

const docsUrl = "https://docs.larkx.ai";
const websiteUrl = "https://larkx.ai";
const noneRecorded = "None recorded in this version's changelog.";

export function parsePublishedPackages(value) {
  if (value == null || value.trim() === "") return [];
  const parsed = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error("PUBLISHED_PACKAGES must be a JSON array.");
  for (const item of parsed) {
    if (!item || typeof item.name !== "string" || typeof item.version !== "string") {
      throw new Error("Each published package needs a name and a version.");
    }
  }
  return parsed;
}

export function changelogSection(markdown, version) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start < 0) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].startsWith("## ")) {
      end = index;
      break;
    }
  }
  return lines
    .slice(start + 1, end)
    .join("\n")
    .trim();
}

function subsections(section) {
  const result = new Map();
  let heading = null;
  let buffer = [];
  const flush = () => {
    if (heading) result.set(heading, buffer.join("\n").trim());
  };
  for (const line of section.split(/\r?\n/)) {
    const match = /^### (.+)$/.exec(line);
    if (match?.[1]) {
      flush();
      heading = match[1].trim();
      buffer = [];
    } else if (heading) {
      buffer.push(line);
    }
  }
  flush();
  return result;
}

function recorded(sections, heading) {
  const value = sections.get(heading);
  return value && value.length > 0 ? value : noneRecorded;
}

export function releaseBody(sdk, version, section) {
  const sections = subsections(section);
  const changelogUrl = `https://github.com/larkxai/larkx/blob/main/${sdk.changelogPath}`;
  return [
    `${sdk.title} v${version} (${sdk.name}).`,
    "",
    "## Summary",
    "",
    `${sdk.title} v${version}.`,
    "",
    "## New capabilities",
    "",
    recorded(sections, "Minor Changes"),
    "",
    "## Improvements",
    "",
    noneRecorded,
    "",
    "## Bug fixes",
    "",
    recorded(sections, "Patch Changes"),
    "",
    "## Breaking changes",
    "",
    recorded(sections, "Major Changes"),
    "",
    "## Installation",
    "",
    "```sh",
    sdk.install,
    "```",
    "",
    "## Documentation",
    "",
    docsUrl,
    "",
    "## Website",
    "",
    websiteUrl,
    "",
    "## Full changelog",
    "",
    changelogUrl,
    "",
  ].join("\n");
}

function compareVersions(left, right) {
  const leftParts = left.split(".").map((part) => Number(part));
  const rightParts = right.split(".").map((part) => Number(part));
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const delta = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

export function planPublicSdkReleases(published, readChangelog, sdks = publicSdks) {
  if (sdks.filter((sdk) => sdk.markLatest).length > 1) {
    throw new Error("Only one public SDK can set markLatest.");
  }
  const plans = [];
  for (const item of published) {
    const sdk = sdks.find((entry) => entry.name === item.name);
    if (!sdk) continue;
    const section = changelogSection(readChangelog(sdk), item.version);
    if (section == null) {
      throw new Error(
        `No changelog section for ${sdk.name}@${item.version} in ${sdk.changelogPath}.`,
      );
    }
    plans.push({
      tag: `${sdk.name}@${item.version}`,
      title: `${sdk.title} v${item.version}`,
      body: releaseBody(sdk, item.version, section),
      markLatest: false,
      name: sdk.name,
      version: item.version,
      claimsLatest: sdk.markLatest === true,
    });
  }
  const latest = plans
    .filter((plan) => plan.claimsLatest)
    .sort((left, right) => compareVersions(left.version, right.version))
    .at(-1);
  if (latest) latest.markLatest = true;
  return plans
    .sort((left, right) => Number(left.markLatest) - Number(right.markLatest))
    .map(({ tag, title, body, markLatest }) => ({ tag, title, body, markLatest }));
}

function runGh(args) {
  const result = spawnSync("gh", args, { encoding: "utf8" });
  return result;
}

function writeNotes(body) {
  const directory = mkdtempSync(join(tmpdir(), "larkx-release-"));
  const notes = join(directory, "notes.md");
  writeFileSync(notes, body);
  return { directory, notes };
}

export function publishReleasePlan(plan, run = runGh) {
  const { directory, notes } = writeNotes(plan.body);
  try {
    const existing = run(["release", "view", plan.tag, "--json", "tagName"]);
    const args = [
      "release",
      existing.status === 0 ? "edit" : "create",
      plan.tag,
      "--title",
      plan.title,
      "--notes-file",
      notes,
    ];
    if (existing.status !== 0) args.push("--verify-tag");
    if (plan.markLatest) args.push("--latest");
    else if (existing.status !== 0) args.push("--latest=false");
    const result = run(args);
    if (result.status !== 0) {
      process.stderr.write(`${result.stdout ?? ""}${result.stderr ?? ""}`);
      process.exit(result.status ?? 1);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function main() {
  const published = parsePublishedPackages(process.env.PUBLISHED_PACKAGES);
  const plans = planPublicSdkReleases(published, (sdk) => readFileSync(sdk.changelogPath, "utf8"));
  if (plans.length === 0) {
    process.stdout.write("No public SDK was published. Skipping GitHub Releases.\n");
    return;
  }
  for (const plan of plans) publishReleasePlan(plan);
}

if (process.argv[1]?.endsWith("public-sdk-releases.mjs")) main();
