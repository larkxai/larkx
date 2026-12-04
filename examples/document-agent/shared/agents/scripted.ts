import type { Json } from "../json.js";
import { DOCUMENT_AGENT, TASK_AGENT } from "./names.js";

export interface ModelCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: { readonly [key: string]: Json };
}

export interface ModelReply {
  readonly message: string | null;
  readonly finish: "stop" | "tool_calls";
  readonly calls: readonly ModelCall[];
}

export interface ScriptedObservation {
  readonly agentId: string;
  readonly toolNames: readonly string[];
}

export interface ScriptedDocumentModel {
  readonly id: "scripted";
  readonly model: "scripted-document-assistant";
  readonly capabilities: { readonly toolCalling: true };
  readonly observations: ScriptedObservation[];
  complete(request: {
    readonly messages: readonly unknown[];
    readonly tools: readonly unknown[];
  }): Promise<ModelReply>;
}

interface ToolTrace {
  readonly name: string;
  readonly body: unknown;
  readonly error: boolean;
}

export function createScriptedDocumentModel(): ScriptedDocumentModel {
  const observations: ScriptedObservation[] = [];
  return {
    id: "scripted",
    model: "scripted-document-assistant",
    capabilities: { toolCalling: true },
    observations,
    async complete(request) {
      const system = messageText(request.messages, "system");
      const agentId = system.match(/Agent id: ([a-z0-9-]+)/)?.[1] ?? "";
      const toolNames = toolNamesOf(request.tools);
      observations.push({ agentId, toolNames });
      const user = messageText(request.messages, "user");
      const tools = toolTrace(request.messages);
      if (tools.some((tool) => tool.error)) {
        return stop(
          `A tool failed: ${String(tools.find((tool) => tool.error)?.body ?? "unknown")}`,
        );
      }
      const rejected = tools.find((tool) => isRejected(tool.body));
      if (rejected !== undefined) {
        return stop(`A tool failed: ${rejection(rejected.body)}`);
      }
      if (agentId === DOCUMENT_AGENT) {
        return documentTurn(user, tools);
      }
      if (agentId === TASK_AGENT) {
        return taskTurn(user, tools);
      }
      throw new Error(
        `Scripted document model has no policy for "${agentId || "an unknown agent"}".`,
      );
    },
  };
}

function documentTurn(user: string, tools: readonly ToolTrace[]): ModelReply {
  const listed = tools.find((tool) => tool.name === "list_documents");
  if (listed === undefined) {
    return call("list_documents", {});
  }
  const names = documentNames(listed.body);
  const reads = tools.filter((tool) => tool.name === "read_document");
  const read = new Set(reads.map((tool) => readName(tool.body)));
  const pending = names.find((name) => !read.has(name));
  if (pending !== undefined) {
    return call("read_document", { name: pending });
  }
  if (wantsChecklist(user) && !tools.some((tool) => tool.name === TASK_AGENT)) {
    const text = reads
      .map((tool) => stringField(record(tool.body), "text"))
      .filter((item) => item.length > 0)
      .join("\n\n")
      .slice(0, 6000);
    return call(TASK_AGENT, { task: `Create a checklist from this document.\n\n${text}` });
  }
  const summary = summaryOf(reads);
  const delegated = tools.find((tool) => tool.name === TASK_AGENT);
  const checklist = delegated === undefined ? "" : delegatedText(delegated.body).trim();
  if (checklist.length === 0 || checklist.startsWith("No action items")) {
    return stop(`Summary:\n${summary}`);
  }
  return stop(`Summary:\n${summary}\n\nChecklist:\n${checklist}`);
}

function taskTurn(user: string, tools: readonly ToolTrace[]): ModelReply {
  const saved = tools.find((tool) => tool.name === "save_checklist");
  if (saved === undefined) {
    const lines = actionLines(user);
    if (lines.length === 0) {
      return stop("No action items were found in the document.");
    }
    return call("save_checklist", {
      title: "Checklist",
      items: lines.map((text) => ({ text })),
    });
  }
  const items = savedItems(saved.body);
  return stop(items.map((text) => `- ${text}`).join("\n"));
}

export function wantsChecklist(request: string): boolean {
  return /\bchecklist\b|\baction items?\b|\btasks\b|\bto-do\b|\btodo\b/i.test(request);
}

function actionLines(text: string): string[] {
  const normalized = text.replaceAll("\\n", "\n");
  const lines = normalized
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "))
    .map((line) => line.replace(/^-\s*/, "").trim());
  return [...new Set(lines)].filter((line) => line.length > 0);
}

function summaryOf(reads: readonly ToolTrace[]): string {
  const blocks = reads.flatMap((tool) => {
    const body = record(tool.body);
    const text = stringField(body, "text");
    if (text.length === 0) {
      return [];
    }
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const heading = lines.find((line) => line.startsWith("#"))?.replace(/^#+\s*/, "");
    const prose = lines
      .filter((line) => !line.startsWith("#") && !line.startsWith("-"))
      .slice(0, 3);
    return [
      [heading ?? stringField(body, "name"), ...prose].filter((line) => line.length > 0).join("\n"),
    ];
  });
  return blocks.length === 0 ? "No readable document was attached." : blocks.join("\n");
}

function savedItems(body: unknown): string[] {
  const items = record(body).items;
  if (!Array.isArray(items)) {
    return [];
  }
  return items.flatMap((item) => {
    const text = stringField(record(item), "text");
    return text.length === 0 ? [] : [text];
  });
}

function call(name: string, args: { readonly [key: string]: Json }): ModelReply {
  return {
    message: null,
    finish: "tool_calls",
    calls: [{ id: `${name}-call`, name, arguments: args }],
  };
}

function stop(message: string): ModelReply {
  return { message, finish: "stop", calls: [] };
}

function messageText(messages: readonly unknown[], role: string): string {
  for (const message of messages) {
    if (!isRecord(message) || message.role !== role || typeof message.content !== "string") {
      continue;
    }
    return message.content;
  }
  return "";
}

function toolTrace(messages: readonly unknown[]): ToolTrace[] {
  const traces: ToolTrace[] = [];
  for (const message of messages) {
    if (!isRecord(message) || message.role !== "tool" || typeof message.content !== "string") {
      continue;
    }
    const name = typeof message.name === "string" ? message.name : "";
    const content = message.content;
    const error = content.startsWith("Tool error:") || content.startsWith("Delegated agent error:");
    const jsonStart = content.indexOf("{");
    const jsonEnd = content.lastIndexOf("}");
    let body: unknown = content;
    if (jsonStart >= 0 && jsonEnd > jsonStart) {
      try {
        body = JSON.parse(content.slice(jsonStart, jsonEnd + 1)) as unknown;
      } catch {
        body = content;
      }
    }
    traces.push({ name, body, error });
  }
  return traces;
}

function toolNamesOf(tools: readonly unknown[]): string[] {
  return tools.flatMap((tool) =>
    isRecord(tool) && typeof tool.name === "string" ? [tool.name] : [],
  );
}

function documentNames(body: unknown): string[] {
  const documents = record(body).documents;
  if (!Array.isArray(documents)) {
    return [];
  }
  return documents.flatMap((item) =>
    isRecord(item) && typeof item.name === "string" ? [item.name] : [],
  );
}

function readName(body: unknown): string {
  return stringField(record(body), "name");
}

function delegatedText(body: unknown): string {
  if (typeof body === "string") {
    return body;
  }
  const value = record(body);
  if (typeof value.message === "string") {
    return value.message;
  }
  const result = value.result;
  if (isRecord(result) && typeof result.message === "string") {
    return result.message;
  }
  return JSON.stringify(body);
}

function isRejected(body: unknown): boolean {
  return record(body).ok === false;
}

function rejection(body: unknown): string {
  const error = record(body).error;
  return typeof error === "string" ? error : "The tool rejected the call.";
}

function stringField(value: { readonly [key: string]: unknown }, key: string): string {
  const item = value[key];
  return typeof item === "string" ? item : "";
}

function record(value: unknown): { readonly [key: string]: unknown } {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
