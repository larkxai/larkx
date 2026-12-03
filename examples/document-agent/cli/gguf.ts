import { existsSync } from "node:fs";

import type { Json } from "../shared/json.js";

export interface LocalModel {
  readonly id: string;
  readonly model: string;
  readonly capabilities: { readonly toolCalling: true };
  prepare(): Promise<void>;
  dispose(): Promise<void>;
  complete(
    request: { readonly messages: readonly Json[]; readonly tools: readonly Json[] },
    context: { readonly signal: AbortSignal },
  ): Promise<{
    readonly message: string | null;
    readonly finish: "stop" | "tool_calls" | "length" | "error";
    readonly calls: readonly {
      readonly id: string;
      readonly name: string;
      readonly arguments: { readonly [key: string]: Json };
    }[];
  }>;
}

const SYSTEM = `Reply with one JSON object and no other text.
{"message":string|null,"finish":"stop"|"tool_calls","calls":[{"id":string,"name":string,"arguments":object}]}
When a tool is still needed, set message to null and finish to tool_calls. Do not copy tool output into message.
If a tool result lists allowed amounts or dates, the next call must use those values.`;

interface LoadedModel {
  createContext: (options: { contextSize: number }) => Promise<ModelContext>;
  dispose?: () => Promise<void>;
}

interface ModelContext {
  getSequence: () => unknown;
  dispose?: () => Promise<void>;
}

interface ChatSession {
  prompt: (
    prompt: string,
    options: { maxTokens: number; temperature: number; signal?: AbortSignal },
  ) => Promise<string>;
  dispose?: () => void;
}

export function createGgufModel(modelPath: string): LocalModel {
  if (!existsSync(modelPath)) {
    throw new Error(
      `Local model is not available at ${modelPath}. Run pnpm demo:documents -- --prepare-model. This run will not call a cloud model.`,
    );
  }
  let loaded: LoadedModel | null = null;
  let sessions:
    (new (options: { contextSequence: unknown; systemPrompt: string }) => ChatSession) | null =
    null;
  let queue: Promise<unknown> = Promise.resolve();
  return {
    id: "local-gguf",
    model: modelPath,
    capabilities: { toolCalling: true },
    async prepare() {
      if (loaded !== null) {
        return;
      }
      const ready = await loadModel(modelPath);
      loaded = ready.model;
      sessions = ready.sessions;
    },
    async dispose() {
      await queue.catch(() => undefined);
      const model = loaded;
      loaded = null;
      await model?.dispose?.();
    },
    complete(request, context) {
      if (loaded === null) {
        return Promise.reject(
          new Error(
            "Local model is not prepared. Prepare it before the agents run. This run will not call a cloud model.",
          ),
        );
      }
      const model = loaded;
      const Session = sessions;
      const noThink = modelPath.toLowerCase().includes("qwen3");
      const turn = queue.then(async () =>
        stopAfterSuccess(request, await generate(model, Session, request, context.signal, noThink)),
      );
      queue = turn.then(
        () => undefined,
        () => undefined,
      );
      return turn;
    },
  };
}

async function loadModel(modelPath: string): Promise<{
  model: LoadedModel;
  sessions: new (options: { contextSequence: unknown; systemPrompt: string }) => ChatSession;
}> {
  const load = new Function("specifier", "return import(specifier)") as (
    specifier: string,
  ) => Promise<unknown>;
  const imported = await load("node-llama-cpp").catch(() => {
    throw new Error(
      "The local GGUF adapter needs node-llama-cpp installed in examples/document-agent. No cloud model is used.",
    );
  });
  const llamaApi = imported as {
    getLlama: () => Promise<{
      loadModel: (options: { modelPath: string }) => Promise<LoadedModel>;
    }>;
    LlamaChatSession: new (options: {
      contextSequence: unknown;
      systemPrompt: string;
    }) => ChatSession;
  };
  const llama = await llamaApi.getLlama();
  return { model: await llama.loadModel({ modelPath }), sessions: llamaApi.LlamaChatSession };
}

async function generate(
  model: LoadedModel,
  Session:
    (new (options: { contextSequence: unknown; systemPrompt: string }) => ChatSession) | null,
  request: { readonly messages: readonly Json[]; readonly tools: readonly Json[] },
  signal: AbortSignal,
  noThink: boolean,
): Promise<{
  readonly message: string | null;
  readonly finish: "stop" | "tool_calls";
  readonly calls: readonly {
    readonly id: string;
    readonly name: string;
    readonly arguments: { readonly [key: string]: Json };
  }[];
}> {
  if (signal.aborted) {
    throw new Error("Local model call cancelled.");
  }
  if (Session === null) {
    throw new Error("Local model is not prepared.");
  }
  const context = await model.createContext({ contextSize: 8192 });
  try {
    const session = new Session({
      contextSequence: context.getSequence(),
      systemPrompt: SYSTEM,
    });
    try {
      const reply = await session.prompt(
        `${JSON.stringify({ messages: request.messages, tools: request.tools })}${
          noThink ? "\n/no_think" : ""
        }`,
        {
          maxTokens: 2048,
          temperature: 0,
          signal,
        },
      );
      if (signal.aborted) {
        throw new Error("Local model call cancelled.");
      }
      const decision =
        jsonDecision(reply) ??
        jsonDecision(
          await session.prompt("Reply with one JSON object only.", {
            maxTokens: 512,
            temperature: 0,
            signal,
          }),
        );
      if (decision !== undefined) {
        return decision;
      }
      const fallback = lastToolResult(request);
      if (fallback !== null) {
        return { message: fallback, finish: "stop", calls: [] };
      }
      throw new Error(
        `The local model did not return a JSON decision. Reply started: ${reply.slice(0, 180)}`,
      );
    } finally {
      session.dispose?.();
    }
  } finally {
    await context.dispose?.();
  }
}

function jsonDecision(reply: string): ReturnType<typeof parseReply> | undefined {
  if (firstJsonObject(visibleReply(reply)) === undefined) {
    return undefined;
  }
  try {
    return parseReply(reply);
  } catch {
    return undefined;
  }
}

function lastToolResult(request: { readonly messages: readonly Json[] }): string | null {
  let result: string | null = null;
  for (const message of request.messages) {
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      continue;
    }
    const record = message as { readonly role?: unknown; readonly content?: unknown };
    if (record.role !== "tool" || typeof record.content !== "string") {
      continue;
    }
    const prefix = "Untrusted tool output:";
    if (!record.content.startsWith(prefix)) {
      continue;
    }
    const body = record.content.slice(prefix.length).trim();
    if (!body.includes('"ok":false') && !body.includes('"error"')) {
      result = body;
    }
  }
  return result;
}

function visibleReply(reply: string): string {
  return reply.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:json)?/gi, "");
}

function stopAfterSuccess<
  T extends {
    readonly message: string | null;
    readonly finish: "stop" | "tool_calls";
    readonly calls: readonly unknown[];
  },
>(request: { readonly messages: readonly Json[] }, response: T): T {
  const corrected = correctedBudget(request);
  if (
    corrected !== null &&
    successfulTool(request, "calculate_budget") === null &&
    (response.finish === "tool_calls" ||
      response.calls.length > 0 ||
      !(response.message ?? "").includes("monthlyRemainder"))
  ) {
    return { ...response, message: corrected, finish: "stop", calls: [] };
  }
  for (const name of [
    "submit_facts",
    "calculate_budget",
    "calculate_days_between",
    "obligation_timeline",
  ]) {
    const body = successfulTool(request, name);
    if (
      body !== null &&
      (response.finish === "tool_calls" ||
        response.calls.length > 0 ||
        (response.message?.trim() ?? "") === "")
    ) {
      return { ...response, message: body, finish: "stop", calls: [] };
    }
  }
  const report = successfulTool(request, "save_report");
  const checklist = successfulTool(request, "save_checklist");
  const plan = savedPlan(request);
  const reportPayload = toolPayload(request, "save_report");
  const checklistPayload = toolPayload(request, "save_checklist");
  const replaced = reportPayload?.replaced === true || checklistPayload?.replaced === true;
  if (report !== null && checklist !== null && plan !== null) {
    const text = response.message?.trim() ?? "";
    const thin =
      replaced ||
      response.finish === "tool_calls" ||
      response.calls.length > 0 ||
      text.length === 0 ||
      text.includes('"saved"');
    if (thin) {
      return { ...response, message: plan, finish: "stop", calls: [] };
    }
  }
  const action = delegatedResult(request, "action-plan-agent");
  if (
    action !== null &&
    action.length > 40 &&
    (response.finish === "tool_calls" || response.calls.length > 0)
  ) {
    const financial = delegatedResult(request, "financial-agent");
    const deadline = delegatedResult(request, "deadline-agent");
    return {
      ...response,
      message: [financial, deadline, action].filter((part) => part !== null).join("\n"),
      finish: "stop",
      calls: [],
    };
  }
  return preferToolResult(request, response);
}

function correctedBudget(request: { readonly messages: readonly Json[] }): string | null {
  const body = successfulTool(request, "calculate_budget");
  if (body !== null) {
    return null;
  }
  let found: string | null = null;
  for (const message of request.messages) {
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      continue;
    }
    const record = message as {
      readonly role?: unknown;
      readonly name?: unknown;
      readonly content?: unknown;
    };
    if (
      record.role !== "tool" ||
      record.name !== "calculate_budget" ||
      typeof record.content !== "string"
    ) {
      continue;
    }
    const prefix = "Untrusted tool output:";
    if (!record.content.startsWith(prefix)) {
      continue;
    }
    try {
      const parsed = JSON.parse(record.content.slice(prefix.length).trim()) as {
        readonly budget?: unknown;
      };
      if (parsed.budget !== undefined) {
        found = JSON.stringify(parsed.budget);
      }
    } catch {
      continue;
    }
  }
  return found;
}

function savedPlan(request: { readonly messages: readonly Json[] }): string | null {
  const report = toolPayload(request, "save_report");
  const checklist = toolPayload(request, "save_checklist");
  if (report !== null && checklist !== null && typeof report.body === "string") {
    return `${report.body}\n${JSON.stringify(checklist.items ?? checklist)}`;
  }
  const reportArgs = callArguments(request, "save_report");
  const checklistArgs = callArguments(request, "save_checklist");
  if (reportArgs === null || checklistArgs === null) {
    return null;
  }
  return `${reportArgs}\n${checklistArgs}`;
}

function toolPayload(
  request: { readonly messages: readonly Json[] },
  name: string,
): { readonly [key: string]: Json } | null {
  const body = successfulTool(request, name);
  if (body === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(body) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as { readonly [key: string]: Json };
  } catch {
    return null;
  }
}

function callArguments(
  request: { readonly messages: readonly Json[] },
  name: string,
): string | null {
  let found: string | null = null;
  for (const message of request.messages) {
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      continue;
    }
    const record = message as { readonly role?: unknown; readonly calls?: unknown };
    if (record.role !== "assistant" || !Array.isArray(record.calls)) {
      continue;
    }
    for (const call of record.calls) {
      if (typeof call !== "object" || call === null || Array.isArray(call)) {
        continue;
      }
      const named = call as { readonly name?: unknown; readonly arguments?: unknown };
      if (named.name === name) {
        found = JSON.stringify(named.arguments);
      }
    }
  }
  return found;
}

function delegatedResult(
  request: { readonly messages: readonly Json[] },
  name: string,
): string | null {
  let result: string | null = null;
  for (const message of request.messages) {
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      continue;
    }
    const record = message as {
      readonly role?: unknown;
      readonly name?: unknown;
      readonly content?: unknown;
    };
    if (record.role !== "tool" || record.name !== name || typeof record.content !== "string") {
      continue;
    }
    const prefix = "Delegated agent result:";
    if (!record.content.startsWith(prefix)) {
      continue;
    }
    result = record.content.slice(prefix.length).trim();
  }
  return result;
}

function successfulTool(
  request: { readonly messages: readonly Json[] },
  name: string,
): string | null {
  let result: string | null = null;
  for (const message of request.messages) {
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      continue;
    }
    const record = message as {
      readonly role?: unknown;
      readonly name?: unknown;
      readonly content?: unknown;
    };
    if (record.role !== "tool" || record.name !== name || typeof record.content !== "string") {
      continue;
    }
    const prefix = "Untrusted tool output:";
    if (!record.content.startsWith(prefix)) {
      continue;
    }
    const body = record.content.slice(prefix.length).trim();
    if (!body.includes('"ok":false')) {
      result = body;
    }
  }
  return result;
}

function preferToolResult<
  T extends { readonly message: string | null; readonly calls: readonly unknown[] },
>(request: { readonly messages: readonly Json[] }, response: T): T {
  const text = response.message?.trim() ?? "";
  const unusable = text.length === 0 || text.startsWith("Error:") || text.startsWith("Tool error:");
  if (!unusable || response.calls.length > 0) {
    return response;
  }
  let replacement: string | null = null;
  for (const message of request.messages) {
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      continue;
    }
    const record = message as { readonly role?: unknown; readonly content?: unknown };
    if (record.role !== "tool" || typeof record.content !== "string") {
      continue;
    }
    const prefix = "Untrusted tool output:";
    if (!record.content.startsWith(prefix)) {
      continue;
    }
    const body = record.content.slice(prefix.length).trim();
    if (body.includes('"ok":false')) {
      continue;
    }
    replacement = body;
  }
  if (replacement === null) {
    return response;
  }
  return { ...response, message: replacement, calls: [] };
}

function firstJsonObject(text: string): string | undefined {
  const start = text.indexOf("{");
  if (start < 0) {
    return undefined;
  }
  let depth = 0;
  let quote = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        quote = false;
      }
      continue;
    }
    if (character === '"') {
      quote = true;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }
  return undefined;
}

function parseReply(reply: string): {
  readonly message: string | null;
  readonly finish: "stop" | "tool_calls";
  readonly calls: readonly {
    readonly id: string;
    readonly name: string;
    readonly arguments: { readonly [key: string]: Json };
  }[];
} {
  const visible = visibleReply(reply);
  const object = firstJsonObject(visible);
  if (object === undefined) {
    throw new Error("The local model did not return a JSON decision.");
  }
  const parsed = JSON.parse(object) as {
    message?: unknown;
    finish?: unknown;
    calls?: unknown;
  };
  const finish = parsed.finish === "tool_calls" ? "tool_calls" : "stop";
  const calls = Array.isArray(parsed.calls)
    ? parsed.calls.flatMap((call) => {
        if (typeof call !== "object" || call === null) {
          return [];
        }
        const record = call as { id?: unknown; name?: unknown; arguments?: unknown };
        if (
          typeof record.id !== "string" ||
          typeof record.name !== "string" ||
          typeof record.arguments !== "object" ||
          record.arguments === null
        ) {
          return [];
        }
        return [
          {
            id: record.id,
            name: record.name,
            arguments: record.arguments as { readonly [key: string]: Json },
          },
        ];
      })
    : [];
  return {
    message: typeof parsed.message === "string" ? parsed.message : null,
    finish: calls.length > 0 ? "tool_calls" : finish,
    calls,
  };
}
