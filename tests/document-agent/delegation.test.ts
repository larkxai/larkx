import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { bindDocumentAgents } from "../../examples/document-agent/shared/agents/register.js";
import { createScriptedDocumentModel } from "../../examples/document-agent/shared/agents/scripted.js";
import {
  FLAGSHIP_PROMPT,
  employmentContract,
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
  it("delegates the flagship request and saves one checklist", async () => {
    const scripted = createScriptedDocumentModel();
    const results = createMemoryResults();
    const { runtime, orchestrator } = await openAssistant(
      [
        { name: "rental-agreement.md", text: rentalAgreement },
        { name: "employment-contract.md", text: employmentContract },
      ],
      results,
      scriptedModel(scripted),
    );
    const run = await orchestrator.start({
      message: `${FLAGSHIP_PROMPT}\n\nAttached documents:\n- rental-agreement.md\n- employment-contract.md`,
    });
    const result = await run.result();
    expect(result.message).toContain("€1,200");
    expect(result.message).toContain("€2,400");
    expect(result.message).toContain("€3,500");
    expect(result.message).toContain("January 5, 2027");
    expect(result.message).toContain("Deposit deadline");
    expect(result.message).toContain("Move-in date");
    expect(result.message).toContain("before");
    expect(result.message).toContain("rental-agreement.md");
    expect(result.message).toContain("employment-contract.md");
    const checklists = results.list().filter((item) => item.kind === "checklist");
    expect(checklists).toHaveLength(1);
    const runs = await runtime.listRuns();
    expect(runs.map((item) => item.workflowName).sort()).toEqual([
      "action-plan-agent",
      "deadline-agent",
      "document-agent",
      "financial-agent",
      "orchestrator",
    ]);
    const history = await run.getHistory();
    expect(
      history.steps.some((step) => step.executionTarget === "agent" && step.status === "COMPLETED"),
    ).toBe(true);
    expect(history.steps.some((step) => step.stepKey.startsWith("tool-"))).toBe(false);
    const documentTools = scripted.observations.filter((item) => item.agentId === "document-agent");
    expect(documentTools.length).toBeGreaterThan(0);
    expect(
      documentTools.every(
        (item) => [...item.toolNames].sort().join() === "list_documents,read_document,submit_facts",
      ),
    ).toBe(true);
    const financialTools = scripted.observations.filter(
      (item) => item.agentId === "financial-agent",
    );
    expect(financialTools.every((item) => item.toolNames.includes("calculate_budget"))).toBe(true);
    expect(financialTools.every((item) => !item.toolNames.includes("read_document"))).toBe(true);
    expect(JSON.stringify(history.events)).not.toContain("Monthly rent");
  });

  it("reuses a committed specialist after the runtime is closed", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-docs-agent-"));
    directories.push(directory);
    const path = join(directory, "agent.sqlite");
    const firstResults = createMemoryResults();
    const first = await openAssistant(
      [
        { name: "rental-agreement.md", text: rentalAgreement },
        { name: "employment-contract.md", text: employmentContract },
      ],
      firstResults,
      scriptedModel(createScriptedDocumentModel()),
      path,
    );
    let childRuns = 0;
    first.runtime.holdExecution(async (event) => {
      if (event.type === "agent-committed" && event.toolName === "document-agent") {
        childRuns += 1;
        await first.runtime.close();
      }
    });
    const run = await first.orchestrator.start({
      message: `${FLAGSHIP_PROMPT}\n\nAttached documents:\n- rental-agreement.md\n- employment-contract.md`,
      runId: "flagship-recovery",
    });
    await expect(run.result()).rejects.toThrow();
    const secondScript = createScriptedDocumentModel();
    const secondResults = createMemoryResults();
    const second = await openAssistant(
      [
        { name: "rental-agreement.md", text: rentalAgreement },
        { name: "employment-contract.md", text: employmentContract },
      ],
      secondResults,
      scriptedModel(secondScript),
      path,
    );
    const resumed = await second.runtime.resume("flagship-recovery");
    const result = await resumed.result();
    expect(result.message).toContain("€2,400");
    expect(
      secondScript.observations.filter((item) => item.agentId === "document-agent"),
    ).toHaveLength(0);
    expect(secondResults.list().filter((item) => item.kind === "checklist")).toHaveLength(1);
    expect(childRuns).toBe(1);
  });

  it("chooses specialists from the prompt", async () => {
    const { runtime, orchestrator } = await openAssistant(
      [{ name: "rental-agreement.md", text: rentalAgreement }],
      createMemoryResults(),
      scriptedModel(createScriptedDocumentModel()),
    );
    const run = await orchestrator.start({
      message: "What is the monthly rent?\n\nAttached documents:\n- rental-agreement.md",
    });
    const result = await run.result();
    expect(result.message).toContain("1200");
    const names = (await runtime.listRuns()).map((item) => item.workflowName);
    expect(names).toContain("financial-agent");
    expect(names).not.toContain("deadline-agent");
    expect(names).not.toContain("action-plan-agent");
  });

  it("completes a malformed document without inventing obligations", async () => {
    const results = createMemoryResults();
    const { orchestrator } = await openAssistant(
      [{ name: "notes.txt", text: "Hello\u0000binary" }],
      results,
      scriptedModel(createScriptedDocumentModel()),
    );
    const result = await (await orchestrator.start({ message: FLAGSHIP_PROMPT })).result();
    expect(result.message).toContain("None found");
    expect(result.message).not.toContain("€1,200");
  });

  it("fails clearly when the local model is unavailable", async () => {
    const { orchestrator } = await openAssistant(
      [{ name: "rental-agreement.md", text: rentalAgreement }],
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
    await expect((await orchestrator.start({ message: FLAGSHIP_PROMPT })).result()).rejects.toThrow(
      /Local model is unavailable/,
    );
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
        await first.orchestrator.start({
          message: `${FLAGSHIP_PROMPT}\n\nAttached documents:\n- rental-agreement.md`,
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
    const { runtime, orchestrator } = await openAssistant(
      [{ name: "rental-agreement.md", text: rentalAgreement }],
      createMemoryResults(),
      scriptedModel(createScriptedDocumentModel()),
    );
    let childStatus = "";
    runtime.holdExecution(async (event) => {
      if (event.type === "agent-requested" && event.toolName === "document-agent") {
        const parent = await runtime.resume(event.runId, { defer: true });
        await parent.cancel();
        if (event.childRunId !== undefined) {
          const child = await runtime.resume(event.childRunId, { defer: true });
          childStatus = (await child.getStatus()).status;
        }
      }
    });
    await expect((await orchestrator.start({ message: FLAGSHIP_PROMPT })).result()).rejects.toThrow(
      /cancel/i,
    );
    expect(childStatus).toBe("CANCELLED");
  });

  it("joins a second resume to the run that is already driving", async () => {
    const { runtime, orchestrator } = await openAssistant(
      [],
      createMemoryResults(),
      scriptedModel(createScriptedDocumentModel()),
    );
    const started = await orchestrator.start({ message: "hello", defer: true });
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
      const { orchestrator } = await openAssistant(
        [{ name: "rental-agreement.md", text: rentalAgreement }],
        createMemoryResults(),
        scriptedModel(createScriptedDocumentModel()),
      );
      await (
        await orchestrator.start({
          message: "What is the monthly rent?\n\nAttached documents:\n- rental-agreement.md",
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
  return { runtime, orchestrator: bound.orchestrator };
}

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "larkx-docs-agent-"));
  directories.push(directory);
  return directory;
}
