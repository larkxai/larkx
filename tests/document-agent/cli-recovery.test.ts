import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

import { describe, expect, it } from "vitest";

const cli = new URL("../../examples/document-agent/dist/cli/main.js", import.meta.url);
const notes = new URL(
  "../../examples/document-agent/shared/fixtures/meeting-notes.md",
  import.meta.url,
);
const prompt = "Summarize this document and create a checklist.";

describe("document assistant process recovery", () => {
  it("resumes a CLI run after SIGKILL without repeating the committed task agent", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-documents-"));
    const database = join(directory, "runs.sqlite");
    const output = join(directory, "results");
    const stopped = await runCli([
      "--model",
      "scripted",
      "--database",
      database,
      "--output-dir",
      output,
      "--file",
      notes.pathname,
      "--interrupt-after",
      "task-agent",
      "--prompt",
      prompt,
    ]);
    expect(stopped.code).toBeNull();
    expect(stopped.signal).toBe("SIGKILL");
    expect(stopped.stdout).toContain("[Document Agent] Started");
    expect(stopped.stdout).toContain("[Document Agent] Delegating to Task Agent");
    expect(stopped.stdout).toContain("[Task Agent] Completed");
    expect(stopped.stdout).not.toContain("[Document Agent] Completed");
    expect(stopped.stdout).toContain("This run does not use the network.");

    const resumed = await runCli([
      "--model",
      "scripted",
      "--database",
      database,
      "--output-dir",
      output,
      "--resume",
      runId(stopped.stdout),
    ]);
    expect(resumed.code).toBe(0);
    expect(resumed.stdout).toContain("[Task Agent] Recovered");
    expect(resumed.stdout).not.toContain("[Task Agent] Started");
    expect(resumed.stdout).toContain("landing page");
    expect(resumed.stdout).toContain("Saved locally.");
    const checklists = readdirSync(output).filter((name) => name.startsWith("checklist-"));
    expect(checklists).toHaveLength(1);
  }, 20000);
});

function runId(stdout: string): string {
  const match = stdout.match(/Run ID: (\S+)/);
  if (match?.[1] === undefined) {
    throw new Error(`Run ID missing from CLI output:\n${stdout}`);
  }
  return match[1];
}

function runCli(
  args: readonly string[],
): Promise<{ code: number | null; signal: NodeJS.Signals | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli.pathname, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code !== 0 && code !== null) {
        reject(new Error(`CLI exited ${code}\n${stderr}\n${stdout}`));
        return;
      }
      resolve({ code, signal, stdout });
    });
  });
}
