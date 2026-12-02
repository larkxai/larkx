import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

import { describe, expect, it } from "vitest";

const cli = new URL("../../examples/document-agent/dist/cli/main.js", import.meta.url);
const rental = new URL(
  "../../examples/document-agent/shared/fixtures/rental-agreement.md",
  import.meta.url,
);
const employment = new URL(
  "../../examples/document-agent/shared/fixtures/employment-contract.md",
  import.meta.url,
);
const prompt =
  "Analyze these documents. Identify my financial obligations, important deadlines and potential conflicts. Create and save a prioritized action plan.";

describe("document assistant process recovery", () => {
  it("resumes a CLI run after SIGKILL without repeating the committed specialist", async () => {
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
      rental.pathname,
      "--file",
      employment.pathname,
      "--interrupt-after",
      "document-agent",
      "--prompt",
      prompt,
    ]);
    expect(stopped.code).toBeNull();
    expect(stopped.signal).toBe("SIGKILL");
    expect(stopped.stdout).toContain("[Document Agent] Completed");
    expect(stopped.stdout).not.toContain("[Financial Agent] Completed");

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
    expect(resumed.stdout).toContain("[Document Agent] Recovered");
    expect(resumed.stdout).not.toContain("[Document Agent] Started");
    expect(resumed.stdout).toContain("€2,400");
    expect(resumed.stdout).toContain("Checklist saved locally.");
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
