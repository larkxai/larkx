import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { bindDocumentAgents } from "../../examples/document-agent/shared/agents/register.js";
import { createScriptedDocumentModel } from "../../examples/document-agent/shared/agents/scripted.js";
import {
  FLAGSHIP_PROMPT,
  SUMMARY_PROMPT,
  meetingNotes,
  rentalAgreement,
} from "../../examples/document-agent/shared/fixtures/index.js";
import type { Json } from "../../examples/document-agent/shared/json.js";
import { createMemoryResults } from "../../examples/document-agent/shared/tools/library.js";
import {
  createMemorySnapshotStore,
  type DocumentSnapshotStore,
} from "../../examples/document-agent/shared/tools/snapshots.js";
import { createNodeTransport } from "../../packages/node/src/node-client.js";
import {
  createRuntime,
  defineTool,
  localAgent,
  sqlite,
  type Agent,
  type JsonSchema,
  type LocalAgent,
  type Model,
  type Runtime,
  type Tool,
} from "../../packages/host/src/runtime.js";

const openRuntimes: Runtime[] = [];
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(openRuntimes.splice(0).map((runtime) => runtime.close()));
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("local document agents", () => {
  it("summarizes without delegating", async () => {
    const scripted = createScriptedDocumentModel();
    const { runtime, documentAgent } = await openAssistant(
      [{ name: "meeting-notes.md", text: meetingNotes }],
      createMemoryResults(),
      scriptedModel(scripted),
    );
    const result = await (
      await documentAgent.start({
        message: `${SUMMARY_PROMPT}\n\nAttached documents:\n- meeting-notes.md`,
      })
    ).result();
    expect(result.message).toContain("Product Launch Meeting");
    expect(result.message).toContain("product launch");
    expect(result.message).not.toContain("Checklist:");
    const names = (await runtime.listRuns()).map((item) => item.workflowName);
    expect(names).toEqual(["document-agent"]);
    expect(scripted.observations.some((item) => item.agentId === "task-agent")).toBe(false);
  });

  it("delegates a checklist request and saves one checklist", async () => {
    const scripted = createScriptedDocumentModel();
    const results = createMemoryResults();
    const { runtime, documentAgent } = await openAssistant(
      [{ name: "meeting-notes.md", text: meetingNotes }],
      results,
      scriptedModel(scripted),
    );
    const run = await documentAgent.start({
      message: `${FLAGSHIP_PROMPT}\n\nAttached documents:\n- meeting-notes.md`,
    });
    const result = await run.result();
    expect(result.message).toContain("Summary:");
    expect(result.message).toContain("Product Launch Meeting");
    expect(result.message).toContain("Checklist:");
    expect(result.message).toContain("Alex should update the landing page by December 7.");
    expect(result.message).toContain("Schedule a follow-up meeting for December 14.");
    const checklists = results.list().filter((item) => item.kind === "checklist");
    expect(checklists).toHaveLength(1);
    const runs = await runtime.listRuns();
    expect(runs.map((item) => item.workflowName).sort()).toEqual(["document-agent", "task-agent"]);
    const history = await run.getHistory();
    expect(
      history.steps.some((step) => step.executionTarget === "agent" && step.status === "COMPLETED"),
    ).toBe(true);
    const documentTools = scripted.observations.filter((item) => item.agentId === "document-agent");
    expect(documentTools.length).toBeGreaterThan(0);
    expect(
      documentTools.every((item) =>
        [...item.toolNames].sort().join().includes("list_documents,read_document"),
      ),
    ).toBe(true);
    expect(documentTools.every((item) => !item.toolNames.includes("save_checklist"))).toBe(true);
    const taskTools = scripted.observations.filter((item) => item.agentId === "task-agent");
    expect(taskTools.length).toBeGreaterThan(0);
    expect(taskTools.every((item) => item.toolNames.includes("save_checklist"))).toBe(true);
    expect(taskTools.every((item) => !item.toolNames.includes("read_document"))).toBe(true);
    expect(JSON.stringify(history.events)).not.toContain("landing page");
  });

  it("reuses a committed task agent after the runtime is closed", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-docs-agent-"));
    directories.push(directory);
    const path = join(directory, "agent.sqlite");
    const results = createMemoryResults();
    const snapshots = createMemorySnapshotStore();
    const first = await openAssistant(
      [{ name: "meeting-notes.md", text: meetingNotes }],
      results,
      scriptedModel(createScriptedDocumentModel()),
      path,
      snapshots,
    );
    let childRuns = 0;
    first.runtime.holdExecution(async (event) => {
      if (event.type === "agent-committed" && event.toolName === "task-agent") {
        childRuns += 1;
        await first.runtime.close();
      }
    });
    const run = await first.documentAgent.start({
      message: `${FLAGSHIP_PROMPT}\n\nAttached documents:\n- meeting-notes.md`,
      runId: "flagship-recovery",
    });
    await expect(run.result()).rejects.toThrow();
    const secondScript = createScriptedDocumentModel();
    const second = await openAssistant(
      [{ name: "meeting-notes.md", text: meetingNotes }],
      results,
      scriptedModel(secondScript),
      path,
      snapshots,
    );
    const resumed = await second.runtime.resume("flagship-recovery");
    const result = await resumed.result();
    expect(result.message).toContain("landing page");
    expect(secondScript.observations.filter((item) => item.agentId === "task-agent")).toHaveLength(
      0,
    );
    expect(results.list().filter((item) => item.kind === "checklist")).toHaveLength(1);
    expect(childRuns).toBe(1);
  });

  it("completes an unreadable document without inventing tasks", async () => {
    const results = createMemoryResults();
    const { documentAgent } = await openAssistant(
      [{ name: "notes.txt", text: "Hello\u0000binary" }],
      results,
      scriptedModel(createScriptedDocumentModel()),
    );
    const result = await (
      await documentAgent.start({
        message: `${FLAGSHIP_PROMPT}\n\nAttached documents:\n- notes.txt`,
      })
    ).result();
    expect(result.message).toContain("not a text document");
    expect(results.list().filter((item) => item.kind === "checklist")).toHaveLength(0);
  });

  it("fails clearly when the local model is unavailable", async () => {
    const { documentAgent } = await openAssistant(
      [{ name: "meeting-notes.md", text: meetingNotes }],
      createMemoryResults(),
      {
        id: "local-gguf",
        model: "missing",
        capabilities: { toolCalling: true },
        async complete() {
          throw new Error("Local model is unavailable.");
        },
      },
    );
    await expect(
      (await documentAgent.start({ message: FLAGSHIP_PROMPT })).result(),
    ).rejects.toThrow(/Local model is unavailable/);
  });

  it("reads the original snapshot after attachments change", async () => {
    const documents = [{ name: "rental-agreement.md", text: rentalAgreement }];
    const snapshots = createMemorySnapshotStore();
    const directory = tempDirectory();
    const path = join(directory, "agent.sqlite");
    const first = await openAssistant(
      documents,
      createMemoryResults(),
      scriptedModel(createScriptedDocumentModel()),
      path,
      snapshots,
    );
    first.runtime.holdExecution(async (event) => {
      if (event.type === "tool-committed" && event.toolName === "list_documents") {
        await first.runtime.close();
      }
    });
    await expect(
      (
        await first.documentAgent.start({
          message: `${SUMMARY_PROMPT}\n\nAttached documents:\n- rental-agreement.md`,
          runId: "snapshot-recovery",
        })
      ).result(),
    ).rejects.toThrow();
    documents[0] = {
      name: "rental-agreement.md",
      text: rentalAgreement.replaceAll("€1,200", "€9,999"),
    };
    const second = await openAssistant(
      documents,
      createMemoryResults(),
      scriptedModel(createScriptedDocumentModel()),
      path,
      snapshots,
    );
    const resumed = await second.runtime.resume("snapshot-recovery");
    const result = await resumed.result();
    expect(result.message).toContain("€1,200");
    expect(result.message).not.toContain("€9,999");
  });

  it("cancels the persisted child when the parent run has no in-memory pointer", async () => {
    const { runtime, documentAgent } = await openAssistant(
      [{ name: "meeting-notes.md", text: meetingNotes }],
      createMemoryResults(),
      scriptedModel(createScriptedDocumentModel()),
    );
    let childStatus = "";
    runtime.holdExecution(async (event) => {
      if (event.type === "agent-requested" && event.toolName === "task-agent") {
        const parent = await runtime.resume(event.runId, { defer: true });
        await parent.cancel();
        if (event.childRunId !== undefined) {
          const child = await runtime.resume(event.childRunId, { defer: true });
          childStatus = (await child.getStatus()).status;
        }
      }
    });
    await expect(
      (
        await documentAgent.start({
          message: `${FLAGSHIP_PROMPT}\n\nAttached documents:\n- meeting-notes.md`,
        })
      ).result(),
    ).rejects.toThrow(/cancel/i);
    expect(childStatus).toBe("CANCELLED");
  });

  it("joins a second resume to the run that is already driving", async () => {
    const { runtime, documentAgent } = await openAssistant(
      [],
      createMemoryResults(),
      scriptedModel(createScriptedDocumentModel()),
    );
    const started = await documentAgent.start({ message: "hello", defer: true });
    const [left, right] = await Promise.all([
      runtime.resume(started.runId),
      runtime.resume(started.runId),
    ]);
    expect(left.runId).toBe(started.runId);
    expect(right.runId).toBe(started.runId);
    const result = await left.result();
    expect((await right.result()).message).toBe(result.message);
  });

  it("does not call the network while the agents run", async () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls.push("fetch");
      throw new Error("network");
    }) as typeof fetch;
    try {
      const { documentAgent } = await openAssistant(
        [{ name: "meeting-notes.md", text: meetingNotes }],
        createMemoryResults(),
        scriptedModel(createScriptedDocumentModel()),
      );
      await (
        await documentAgent.start({
          message: `${SUMMARY_PROMPT}\n\nAttached documents:\n- meeting-notes.md`,
        })
      ).result();
      expect(calls).toEqual([]);
    } finally {
      globalThis.fetch = original;
    }
  });
});

function scriptedModel(scripted: ReturnType<typeof createScriptedDocumentModel>): Model {
  return {
    id: scripted.id,
    model: scripted.model,
    capabilities: scripted.capabilities,
    complete: (request) => scripted.complete(request),
  };
}

async function openAssistant(
  documents: { name: string; text: string }[],
  results: ReturnType<typeof createMemoryResults>,
  model: Model,
  path = join(tempDirectory(), "agent.sqlite"),
  snapshots: DocumentSnapshotStore = createMemorySnapshotStore(),
) {
  let now = 50_000;
  const runtime = await createRuntime({
    storage: sqlite(path),
    transport: createNodeTransport(),
    ownerId: "document-assistant",
    leaseMs: 0,
    now: () => now,
    sleep: async (milliseconds) => {
      now += milliseconds;
    },
  });
  openRuntimes.push(runtime);
  runtime.holdExecution((event) => {
    if (event.type === "run-started") {
      snapshots.capture(event.runId, documents);
    }
    if (event.type === "agent-requested" && event.childRunId !== undefined) {
      snapshots.alias(event.childRunId, event.runId);
    }
  });
  const bound = bindDocumentAgents<Tool, LocalAgent, Agent>(snapshots, results, {
    model,
    defineTool: (tool) =>
      defineTool({
        name: tool.name,
        description: tool.description,
        effects: tool.effects,
        schema: tool.schema as JsonSchema,
        handler: (input, context) => tool.handler(input as Json, context),
      }),
    localAgent: (agent, spec) =>
      localAgent(agent, { description: spec.description, schema: spec.schema as JsonSchema }),
    createAgent: (plan) =>
      runtime.createAgent({
        name: plan.name,
        version: plan.version,
        instructions: plan.instructions,
        model,
        tools: [...plan.tools],
        agents: [...plan.agents],
        maxIterations: plan.maxIterations,
        maxToolCalls: plan.maxToolCalls,
        maxContextChars: plan.maxContextChars,
      }),
  });
  return { runtime, documentAgent: bound.documentAgent };
}

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "larkx-docs-agent-"));
  directories.push(directory);
  return directory;
}
