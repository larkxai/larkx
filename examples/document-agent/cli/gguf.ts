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
When a tool is still needed, set message to null and finish to tool_calls.
After save_checklist succeeds, stop. Do not use a network.`;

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

type Decision = {
  readonly message: string | null;
  readonly finish: "stop" | "tool_calls";
  readonly calls: readonly {
    readonly id: string;
    readonly name: string;
    readonly arguments: { readonly [key: string]: Json };
  }[];
};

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
        stopAfterChecklist(
          request,
          await generate(model, Session, request, context.signal, noThink),
        ),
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
): Promise<Decision> {
  if (signal.aborted) {
    throw new Error("Local model call cancelled.");
  }
  if (Session === null) {
    throw new Error("Local model is not prepared.");
  }
  const context = await model.createContext({ contextSize: 4096 });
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
        { maxTokens: 1024, temperature: 0, signal },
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
        return deferDelegation(decision);
      }
      throw new Error(
        `The local model did not return a JSON decision. Reply length ${String(reply.length)}. Start: ${reply.slice(0, 240)} End: ${reply.slice(-160)}`,
      );
    } finally {
      session.dispose?.();
    }
  } finally {
    await context.dispose?.();
  }
}

function deferDelegation(decision: Decision): Decision {
  const reads = decision.calls.some(
    (call) => call.name === "list_documents" || call.name === "read_document",
  );
  if (!reads || !decision.calls.some((call) => call.name === "task-agent")) {
    return decision;
  }
  const calls = decision.calls.filter((call) => call.name !== "task-agent");
  return calls.length === 0 ? decision : { message: null, finish: "tool_calls", calls };
}

function stopAfterChecklist<T extends Decision>(
  request: { readonly messages: readonly Json[] },
  response: T,
): T {
  const saved = successfulTool(request, "save_checklist");
  if (saved === null) {
    return response;
  }
  if (
    response.finish === "tool_calls" ||
    response.calls.length > 0 ||
    (response.message ?? "") === ""
  ) {
    return { ...response, message: saved, finish: "stop", calls: [] };
  }
  return response;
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

function jsonDecision(reply: string): Decision | undefined {
  if (firstJsonObject(visibleReply(reply)) === undefined) {
    return undefined;
  }
  try {
    const decision = parseReply(reply);
    if (decision.finish === "tool_calls" && decision.calls.length === 0) {
      return salvageChecklist(visibleReply(reply)) ?? undefined;
    }
    return decision;
  } catch {
    return salvageChecklist(visibleReply(reply));
  }
}

function salvageChecklist(text: string): Decision | undefined {
  if (!text.includes("save_checklist")) {
    return undefined;
  }
  const items = labeledStrings(text, "text");
  if (items.length === 0) {
    return undefined;
  }
  const title = labeledStrings(text, "title")[0] ?? "Checklist";
  return {
    message: null,
    finish: "tool_calls",
    calls: [
      {
        id: "save_checklist",
        name: "save_checklist",
        arguments: { title, items: items.map((item) => ({ text: item })) },
      },
    ],
  };
}

function labeledStrings(text: string, key: string): string[] {
  const needle = `"${key}"`;
  const found: string[] = [];
  let index = 0;
  while (index < text.length) {
    const at = text.indexOf(needle, index);
    if (at < 0) {
      break;
    }
    let cursor = at + needle.length;
    while (text[cursor] === " " || text[cursor] === "\n") {
      cursor += 1;
    }
    if (text[cursor] !== ":") {
      index = at + needle.length;
      continue;
    }
    cursor += 1;
    while (text[cursor] === " " || text[cursor] === "\n") {
      cursor += 1;
    }
    const value = text[cursor] === '"' ? readJsonString(text, cursor) : undefined;
    if (value === undefined) {
      index = cursor + 1;
      continue;
    }
    found.push(value.value);
    index = value.next;
  }
  return found;
}

function readJsonString(
  text: string,
  start: number,
): { readonly value: string; readonly next: number } | undefined {
  let value = "";
  let escaped = false;
  for (let index = start + 1; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (escaped) {
      value += character === "n" ? "\n" : character === "t" ? "\t" : character;
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (character === '"') {
      return { value, next: index + 1 };
    }
    value += character;
  }
  return undefined;
}

function visibleReply(reply: string): string {
  return reply.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:json)?/gi, "");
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
  const closed = closeTruncatedJson(text.slice(start));
  return closed === text.slice(start) ? undefined : firstJsonObject(closed);
}

function closeTruncatedJson(text: string): string {
  const stack: string[] = [];
  let quote = false;
  let escaped = false;
  for (const character of text) {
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
      stack.push("}");
    } else if (character === "[") {
      stack.push("]");
    } else if ((character === "}" || character === "]") && stack[stack.length - 1] === character) {
      stack.pop();
    }
  }
  if (quote || stack.length === 0) {
    return text;
  }
  return text + stack.reverse().join("");
}

function parseReply(reply: string): Decision {
  const object = firstJsonObject(visibleReply(reply));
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
    ? parsed.calls.flatMap((call, index) => {
        if (typeof call !== "object" || call === null) {
          return [];
        }
        const record = call as { id?: unknown; name?: unknown; arguments?: unknown };
        const args = callArguments(record.arguments);
        if (typeof record.name !== "string" || record.name.length === 0 || args === undefined) {
          return [];
        }
        return [
          {
            id: typeof record.id === "string" && record.id.length > 0 ? record.id : `call-${index}`,
            name: record.name,
            arguments: args,
          },
        ];
      })
    : [];
  if (finish === "tool_calls" && calls.length === 0) {
    throw new Error("The local model requested tool calls but did not name any.");
  }
  return {
    message: typeof parsed.message === "string" ? parsed.message : null,
    finish: calls.length > 0 ? "tool_calls" : "stop",
    calls,
  };
}

function callArguments(value: unknown): { readonly [key: string]: Json } | undefined {
  if (typeof value === "string") {
    try {
      return callArguments(JSON.parse(value) as unknown);
    } catch {
      return undefined;
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as { readonly [key: string]: Json };
}
