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
Call only a tool from the request. Put numbers and dates from the conversation into arguments. Do not invent them.`;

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
      const turn = queue.then(() => generate(model, Session, request, context.signal));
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
        JSON.stringify({ messages: request.messages, tools: request.tools }),
        {
          maxTokens: 700,
          temperature: 0,
          signal,
        },
      );
      if (signal.aborted) {
        throw new Error("Local model call cancelled.");
      }
      return parseReply(reply);
    } finally {
      session.dispose?.();
    }
  } finally {
    await context.dispose?.();
  }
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
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("The local model did not return a JSON decision.");
  }
  const parsed = JSON.parse(reply.slice(start, end + 1)) as {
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
