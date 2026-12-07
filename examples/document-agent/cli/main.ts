import { createInterface } from "node:readline/promises";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir, platform } from "node:os";
import { stdin, stdout } from "node:process";

import {
  createRuntime,
  defineTool,
  localAgent,
  sqlite,
  type Agent,
  type HostEvent,
  type JsonSchema,
  type LocalAgent,
  type Model,
  type Runtime,
  type Tool,
} from "@larkxai/node";

import { DOCUMENT_AGENT, agentLabel } from "../shared/agents/names.js";
import { bindDocumentAgents } from "../shared/agents/register.js";
import { createScriptedDocumentModel } from "../shared/agents/scripted.js";
import { timelineFromHistory, type TimelineEvent } from "../shared/agents/timeline.js";
import { FIXTURES, fixtureByName } from "../shared/fixtures/index.js";
import type { Json } from "../shared/json.js";
import type { StoredDocument } from "../shared/tools/library.js";
import { childRunIds } from "../shared/tools/snapshots.js";
import { extractPdfText } from "../shared/tools/pdf.js";
import { DESKTOP_MODELS, MOBILE_MODELS } from "../shared/models.js";
import { createGgufModel } from "./gguf.js";
import { createFileResults, createRunSnapshots, rememberDocuments } from "./storage.js";

interface CliOptions {
  readonly files: readonly string[];
  readonly prompt?: string;
  readonly interactive: boolean;
  readonly resume?: string;
  readonly model: string;
  readonly database: string;
  readonly outputDir: string;
  readonly interruptAfter?: string;
  readonly prepareModel: boolean;
  readonly examples: boolean;
}

const MODEL_DIR = join(homedir(), ".larkx", "document-agent", "models");
const DEFAULT_MODEL = join(MODEL_DIR, "qwen3-8b-q4_k_m.gguf");

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.prepareModel) {
    stdout.write("Install the desktop inference package, then download a local GGUF.\n");
    stdout.write("pnpm --filter @larkxai/example-document-agent add node-llama-cpp@3.22.4\n\n");
    for (const model of DESKTOP_MODELS) {
      stdout.write(
        `${model.id}\n  ${join(MODEL_DIR, model.file)}\n  curl -L --fail -o ${join(MODEL_DIR, model.file)} ${model.url}\n\n`,
      );
    }
    stdout.write(
      `The default --model local file is ${DEFAULT_MODEL}.\nPhone models, selected in the app, are ${MOBILE_MODELS.join(", ")}.\nNeither path calls a cloud model.\n`,
    );
    return;
  }
  const root = join(homedir(), ".larkx", "document-agent");
  const database = options.database.length > 0 ? options.database : join(root, "runs.sqlite");
  const outputDir = options.outputDir.length > 0 ? options.outputDir : join(root, "results");
  mkdirSync(join(database, ".."), { recursive: true });
  const runtime = await createRuntime({
    storage: sqlite(database),
    ownerId: "document-assistant",
    leaseMs: 0,
  });
  const attached: StoredDocument[] = [];
  const snapshots = createRunSnapshots(`${database}.snapshots`);
  const model = createModel(options);
  await model.prepare();
  const bound = bindDocumentAgents<Tool, LocalAgent, Agent>(
    snapshots,
    createFileResults(outputDir),
    {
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
          model: plan.model as Model,
          tools: [...plan.tools],
          agents: [...plan.agents],
          maxIterations: plan.maxIterations,
          maxToolCalls: plan.maxToolCalls,
          maxContextChars: plan.maxContextChars,
        }),
    },
  );
  runtime.holdExecution((event) => {
    if (event.type === "agent-requested" && event.childRunId !== undefined) {
      snapshots.alias(event.childRunId, event.runId);
    }
  });
  try {
    if (options.interactive) {
      await interactive(runtime, options, snapshots, attached, bound.documentAgent);
      return;
    }
    if (options.resume !== undefined) {
      await drive(runtime, options, snapshots, attached, bound.documentAgent, "", options.resume);
      return;
    }
    if (options.prompt === undefined) {
      throw new Error("Pass --prompt, --interactive, or --resume <runId>.");
    }
    replaceDocuments(attached, loadDocuments(options));
    rememberDocuments(sessionPath(database), attached);
    await drive(
      runtime,
      options,
      snapshots,
      attached,
      bound.documentAgent,
      options.prompt,
      undefined,
    );
  } finally {
    await model.dispose();
    await runtime.close();
  }
}

async function interactive(
  runtime: Runtime,
  options: CliOptions,
  snapshots: ReturnType<typeof createRunSnapshots>,
  attached: StoredDocument[],
  documentAgent: Agent,
): Promise<void> {
  const input = createInterface({ input: stdin, output: stdout });
  stdout.write(
    "Document Assistant. Commands: /examples, /attach <path>, /resume <runId>, /new, /quit\n",
  );
  try {
    for (;;) {
      const line = (await input.question("> ")).trim();
      if (line === "/quit") {
        return;
      }
      if (line === "/new") {
        attached.splice(0, attached.length);
        stdout.write("Started a new conversation.\n");
        continue;
      }
      if (line === "/examples") {
        replaceDocuments(attached, FIXTURES);
        stdout.write(`Attached ${FIXTURES.map((item) => item.name).join(", ")}.\n`);
        continue;
      }
      if (line.startsWith("/attach ")) {
        attached.push(readDocument(line.slice("/attach ".length).trim()));
        stdout.write(`Attached ${attached[attached.length - 1]?.name ?? "document"}.\n`);
        continue;
      }
      if (line.startsWith("/resume ")) {
        await drive(
          runtime,
          options,
          snapshots,
          attached,
          documentAgent,
          "",
          line.slice("/resume ".length).trim(),
        );
        continue;
      }
      if (line.length === 0) {
        continue;
      }
      await drive(runtime, options, snapshots, attached, documentAgent, line, undefined);
    }
  } finally {
    input.close();
  }
}

async function drive(
  runtime: Runtime,
  options: CliOptions,
  snapshots: ReturnType<typeof createRunSnapshots>,
  documents: readonly StoredDocument[],
  documentAgent: Agent,
  prompt: string,
  resume: string | undefined,
): Promise<void> {
  const results = createFileResults(
    options.outputDir.length > 0
      ? options.outputDir
      : join(homedir(), ".larkx", "document-agent", "results"),
  );
  printHeader(runtime, options);
  const active =
    resume === undefined
      ? await documentAgent.start({ message: userText(prompt, documents), defer: true })
      : await runtime.resume(resume, { defer: true });
  stdout.write(`Run ID: ${active.runId}\n\n`);
  if (resume === undefined) {
    snapshots.capture(active.runId, documents);
  } else {
    await restoreSnapshots(runtime, active.runId, snapshots);
    await printRecovered(runtime, resume);
  }
  const names = new Map<string, string>();
  const planned = { value: resume !== undefined };
  const stop = runtime.observe((event) => {
    printEvent(event, active.runId, names, planned);
    if (options.interruptAfter === "model" && event.type === "model-committed") {
      stdout.write("Interrupting after the model decision was committed.\n");
      process.kill(process.pid, "SIGKILL");
    }
    if (
      options.interruptAfter !== undefined &&
      options.interruptAfter !== "model" &&
      event.type === "agent-committed" &&
      event.toolName === options.interruptAfter
    ) {
      stdout.write(`Interrupting after ${agentLabel(options.interruptAfter)} committed.\n`);
      process.kill(process.pid, "SIGKILL");
    }
  });
  active.schedule();
  try {
    const result = await active.result();
    const saved = results.list().some((item) => item.kind === "checklist");
    stdout.write(`[${agentLabel(DOCUMENT_AGENT)}] Completed\n\n`);
    stdout.write(`${result.message}\n`);
    if (saved) {
      stdout.write("\nSaved locally.\n");
    }
  } finally {
    stop();
  }
}

function resolveModelPath(token: string): string {
  if (token === "local") {
    return DEFAULT_MODEL;
  }
  const known = DESKTOP_MODELS.find((model) => model.id === token);
  return known === undefined ? token : join(MODEL_DIR, known.file);
}

function createModel(
  options: CliOptions,
): Model & { prepare(): Promise<void>; dispose(): Promise<void> } {
  if (options.model === "scripted") {
    const scripted = createScriptedDocumentModel();
    return {
      id: scripted.id,
      model: scripted.model,
      capabilities: scripted.capabilities,
      complete: (request) => scripted.complete(request),
      prepare: async () => undefined,
      dispose: async () => undefined,
    };
  }
  return createGgufModel(resolveModelPath(options.model));
}

async function restoreSnapshots(
  runtime: Runtime,
  runId: string,
  snapshots: ReturnType<typeof createRunSnapshots>,
): Promise<void> {
  const run = await runtime.resume(runId, { defer: true });
  const history = await run.getHistory();
  for (const childRunId of childRunIds(history.events)) {
    snapshots.alias(childRunId, runId);
    await restoreSnapshots(runtime, childRunId, snapshots);
  }
}

function printHeader(runtime: Runtime, options: CliOptions): void {
  const system = platform() === "darwin" ? "macOS" : platform() === "win32" ? "Windows" : "Linux";
  stdout.write("LarkX Multi-Agent Document Assistant\n\n");
  stdout.write(`Platform: ${system}\n`);
  stdout.write(
    `Runtime: ${runtime.versions.backend === "native-cpp" ? "Native C++" : runtime.versions.backend}\n`,
  );
  stdout.write(`Inference: ${options.model === "scripted" ? "Scripted" : "Local"}\n`);
  stdout.write("Storage: SQLite\n");
  stdout.write(`Network: ${networkStatus()}\n`);
  stdout.write("This run does not use the network.\n\n");
}

function printEvent(
  event: HostEvent,
  parentId: string,
  names: Map<string, string>,
  planned: { value: boolean },
): void {
  if (
    event.type === "agent-requested" &&
    event.childRunId !== undefined &&
    event.toolName !== undefined
  ) {
    names.set(event.childRunId, event.toolName);
  }
  if (event.runId === parentId && event.type === "model-requested" && !planned.value) {
    planned.value = true;
    stdout.write(`[${agentLabel(DOCUMENT_AGENT)}] Started\n`);
    return;
  }
  if (event.type === "agent-requested" && event.toolName !== undefined) {
    stdout.write(`[${agentLabel(DOCUMENT_AGENT)}] Delegating to ${agentLabel(event.toolName)}\n`);
    stdout.write(
      `  [${agentLabel(event.toolName)}] ${event.resumed === true ? "Continuing" : "Started"}\n`,
    );
    return;
  }
  if (event.type === "tool-requested" && event.toolName !== undefined) {
    const agent = event.runId === parentId ? DOCUMENT_AGENT : names.get(event.runId);
    if (agent !== undefined) {
      const indent = event.runId === parentId ? "" : "  ";
      stdout.write(`${indent}[${agentLabel(agent)}] ${event.toolName}\n`);
    }
    return;
  }
  if (event.type === "agent-committed" && event.toolName !== undefined) {
    const label =
      event.status === "FAILED"
        ? "Failed"
        : event.status === "CANCELLED"
          ? "Cancelled"
          : "Completed";
    stdout.write(`  [${agentLabel(event.toolName)}] ${label}\n`);
  }
}

async function printRecovered(runtime: Runtime, runId: string): Promise<void> {
  const parent = await runtime.resume(runId, { defer: true });
  const history = await parent.getHistory();
  const children = new Map<string, readonly TimelineEvent[]>();
  for (const event of history.events) {
    const payload = payloadRecord(event.payload);
    const childRunId = typeof payload.childRunId === "string" ? payload.childRunId : "";
    if (event.type === "STEP_STARTED" && childRunId.length > 0 && !children.has(childRunId)) {
      const child = await runtime.resume(childRunId, { defer: true });
      const childHistory = await child.getHistory();
      children.set(childRunId, childHistory.events.map(toTimelineEvent));
    }
  }
  for (const row of timelineFromHistory(history.events.map(toTimelineEvent), children)) {
    const indent = row.agent === DOCUMENT_AGENT ? "" : "  ";
    if (row.phase === "tool" && row.tool !== undefined) {
      stdout.write(`${indent}[${row.label}] ${row.tool}\n`);
    } else if (row.phase === "recovered" || row.phase === "completed") {
      stdout.write(`${indent}[${row.label}] Recovered\n`);
    }
  }
}

function toTimelineEvent(item: {
  readonly type?: string;
  readonly payload: unknown;
}): TimelineEvent {
  const payload = payloadRecord(item.payload);
  return item.type === undefined ? { payload } : { type: item.type, payload };
}

function payloadRecord(value: unknown): { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as { readonly [key: string]: unknown })
    : {};
}

function userText(prompt: string, documents: readonly StoredDocument[]): string {
  if (documents.length === 0) {
    return prompt;
  }
  return `${prompt}\n\nAttached documents:\n${documents.map((document) => `- ${document.name}`).join("\n")}`;
}

function loadDocuments(options: CliOptions): StoredDocument[] {
  const documents = options.examples ? [...FIXTURES] : [];
  for (const file of options.files) {
    documents.push(readDocument(file));
  }
  return documents;
}

function readDocument(file: string): StoredDocument {
  const fixture = fixtureByName(file) ?? fixtureByName(basename(file));
  if (!existsSync(file)) {
    if (fixture !== undefined) {
      return fixture;
    }
    throw new Error(`Document not found: ${file}`);
  }
  const bytes = readFileSync(file);
  if (file.toLowerCase().endsWith(".pdf")) {
    const extracted = extractPdfText(bytes);
    if (extracted.error !== undefined) {
      throw new Error(extracted.error);
    }
    return { name: basename(file), text: extracted.text };
  }
  const text = bytes.toString("utf8");
  if (text.includes("\u0000")) {
    throw new Error(`${file} is not a text document.`);
  }
  return { name: basename(file), text };
}

function replaceDocuments(target: StoredDocument[], next: readonly StoredDocument[]): void {
  target.splice(0, target.length, ...next);
}

function sessionPath(database: string): string {
  return `${database}.documents.json`;
}

function networkStatus(): string {
  try {
    const routes = readFileSync("/proc/net/route", "utf8").split("\n").slice(1);
    const online = routes.some((line) => {
      const parts = line.trim().split(/\s+/);
      return parts[1] === "00000000" && parts[2] !== undefined && parts[2] !== "00000000";
    });
    return online ? "Online" : "Offline";
  } catch {
    return "Unknown";
  }
}

function parseArgs(argv: readonly string[]): CliOptions {
  const files: string[] = [];
  let prompt: string | undefined;
  let interactive = false;
  let resume: string | undefined;
  let model = "local";
  let database = "";
  let outputDir = "";
  let interruptAfter: string | undefined;
  let prepareModel = false;
  let examples = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = argv[index + 1];
    if (token === "--file" && next !== undefined) {
      files.push(next);
      index += 1;
    } else if (token === "--prompt" && next !== undefined) {
      prompt = next;
      index += 1;
    } else if (token === "--interactive") {
      interactive = true;
    } else if (token === "--resume" && next !== undefined) {
      resume = next;
      index += 1;
    } else if (token === "--model" && next !== undefined) {
      model = next;
      index += 1;
    } else if (token === "--database" && next !== undefined) {
      database = next;
      index += 1;
    } else if (token === "--output-dir" && next !== undefined) {
      outputDir = next;
      index += 1;
    } else if (token === "--interrupt-after" && next !== undefined) {
      interruptAfter = next;
      index += 1;
    } else if (token === "--prepare-model") {
      prepareModel = true;
    } else if (token === "--examples") {
      examples = true;
    } else if (token === "--") {
      continue;
    } else if (token !== undefined) {
      throw new Error(`Unknown argument ${token}`);
    }
  }
  return {
    files,
    ...(prompt === undefined ? {} : { prompt }),
    interactive,
    ...(resume === undefined ? {} : { resume }),
    model,
    database,
    outputDir,
    ...(interruptAfter === undefined ? {} : { interruptAfter }),
    prepareModel,
    examples,
  };
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Document assistant failed.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
