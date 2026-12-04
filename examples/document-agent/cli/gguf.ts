import { existsSync } from "node:fs";

import { asJson, isRecord, type Json } from "../shared/json.js";

export interface LocalModel {
  readonly id: string;
  readonly model: string;
  readonly capabilities: { readonly toolCalling: true };
  prepare(): Promise<void>;
  dispose(): Promise<void>;
  complete(
    request: { readonly messages: readonly Json[]; readonly tools: readonly Json[] },
    context: { readonly signal: AbortSignal },
  ): Promise<ModelDecision>;
}

export interface ModelDecision {
  readonly message: string | null;
  readonly finish: "stop" | "tool_calls" | "length" | "error";
  readonly calls: readonly {
    readonly id: string;
    readonly name: string;
    readonly arguments: { readonly [key: string]: Json };
  }[];
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
  };
}

export type ChatTurn =
  | { readonly type: "system"; readonly text: string }
  | { readonly type: "user"; readonly text: string }
  | { readonly type: "model"; readonly response: readonly ModelTurnPart[] };

export type ModelTurnPart =
  | string
  | {
      readonly type: "functionCall";
      readonly name: string;
      readonly params: { readonly [key: string]: Json };
      readonly result: string;
    };

export interface FunctionDefinition {
  readonly description?: string;
  readonly params?: Json;
}

export interface NativeGeneration {
  readonly response: string;
  readonly functionCalls?: readonly {
    readonly functionName: string;
    readonly params: unknown;
  }[];
  readonly metadata: { readonly stopReason: string };
  readonly lastEvaluation?: { readonly contextShiftMetadata?: unknown };
}

export interface NativeGenerator {
  generate(
    history: readonly ChatTurn[],
    functions: Readonly<Record<string, FunctionDefinition>> | undefined,
    signal: AbortSignal,
  ): Promise<{
    readonly generation: NativeGeneration;
    readonly inputTokens?: number;
    readonly outputTokens?: number;
  }>;
}

const CONTEXT_SIZE = 4096;
const MAX_TOKENS = 1024;

export function createGgufModel(modelPath: string): LocalModel {
  if (!existsSync(modelPath)) {
    throw new Error(
      `Local model is not available at ${modelPath}. Run pnpm demo:documents -- --prepare-model. This run will not call a cloud model.`,
    );
  }
  let loaded: LoadedModel | null = null;
  let llama: LlamaApi | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  return {
    id: "local-gguf",
    model: modelPath,
    capabilities: { toolCalling: true },
    async prepare() {
      if (loaded !== null) {
        return;
      }
      const ready = await loadRuntime(modelPath);
      loaded = ready.model;
      llama = ready.llama;
    },
    async dispose() {
      await queue.catch(() => undefined);
      const model = loaded;
      loaded = null;
      llama = null;
      await model?.dispose?.();
    },
    complete(request, context) {
      if (loaded === null || llama === null) {
        return Promise.reject(
          new Error(
            "Local model is not prepared. Prepare it before the agents run. This run will not call a cloud model.",
          ),
        );
      }
      const model = loaded;
      const api = llama;
      const turn = queue.then(async () => {
        const decision = await completeNativeRequest(
          llamaGenerator(api, model, modelPath),
          request,
          context.signal,
        );
        const input = decision.usage?.inputTokens;
        const output = decision.usage?.outputTokens;
        process.stderr.write(
          `local-gguf inputTokens=${input === undefined ? "" : String(input)} outputTokens=${output === undefined ? "" : String(output)} finish=${decision.finish} calls=${String(decision.calls.length)}\n`,
        );
        return decision;
      });
      queue = turn.then(
        () => undefined,
        () => undefined,
      );
      return turn;
    },
  };
}

export async function completeNativeRequest(
  generator: NativeGenerator,
  request: { readonly messages: readonly Json[]; readonly tools: readonly Json[] },
  signal: AbortSignal,
): Promise<ModelDecision> {
  if (signal.aborted) {
    throw cancelled();
  }
  const history = chatHistoryFromMessages(request.messages);
  const functions = functionDefinitions(request.tools);
  let generated: Awaited<ReturnType<NativeGenerator["generate"]>>;
  try {
    generated = await generator.generate(history, functions, signal);
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
      throw cancelled();
    }
    throw error;
  }
  if (signal.aborted) {
    throw cancelled();
  }
  if (
    generated.generation.lastEvaluation?.contextShiftMetadata !== undefined &&
    generated.generation.lastEvaluation.contextShiftMetadata !== null
  ) {
    throw new Error(
      "The conversation does not fit in the local context window. This completion was discarded and earlier messages were not reused as a shorter prompt.",
    );
  }
  const decision = decisionFromGeneration(generated.generation);
  const usage = tokenUsage(generated.inputTokens, generated.outputTokens);
  return usage === undefined ? decision : { ...decision, usage };
}

export function chatHistoryFromMessages(messages: readonly Json[]): ChatTurn[] {
  const history: ChatTurn[] = [];
  let index = 0;
  while (index < messages.length) {
    const message = recordAt(messages, index);
    const role = stringField(message, "role");
    if (role === "system" || role === "user") {
      history.push({ type: role, text: stringField(message, "content") });
      index += 1;
      continue;
    }
    if (role !== "assistant") {
      throw new Error(`The model history has a ${role} message without a preceding function call.`);
    }
    const calls = committedCalls(message.calls);
    const text = message.content === null ? "" : stringField(message, "content");
    const results = new Map<string, string>();
    let cursor = index + 1;
    while (cursor < messages.length) {
      const next = recordAt(messages, cursor);
      if (stringField(next, "role") !== "tool") {
        break;
      }
      const callId = stringField(next, "callId");
      if (results.has(callId)) {
        throw new Error(`Function result ${callId} is repeated in the model history.`);
      }
      results.set(callId, stringField(next, "content"));
      cursor += 1;
    }
    const response: ModelTurnPart[] = [];
    if (text.length > 0) {
      response.push(text);
    }
    for (const call of calls) {
      const result = results.get(call.id);
      if (result === undefined) {
        throw new Error(
          `Function call ${call.id} has no committed result. The adapter will not run ${call.name}.`,
        );
      }
      response.push({
        type: "functionCall",
        name: call.name,
        params: call.arguments,
        result,
      });
      results.delete(call.id);
    }
    const leftover = results.keys().next().value;
    if (leftover !== undefined) {
      throw new Error(`Function result ${leftover} does not match a committed function call.`);
    }
    if (response.length === 0) {
      throw new Error("An assistant turn has no text and no function call.");
    }
    history.push({ type: "model", response });
    index = cursor;
  }
  return history;
}

export function decisionFromGeneration(generation: NativeGeneration): ModelDecision {
  const stop = generation.metadata.stopReason;
  if (stop === "abort") {
    throw cancelled();
  }
  if (stop === "maxTokens") {
    const text = generation.response.trim();
    return {
      message: text.length > 0 ? text : null,
      finish: "length",
      calls: [],
    };
  }
  const produced = generation.functionCalls ?? [];
  if (stop === "functionCalls") {
    if (produced.length === 0) {
      throw new Error("The local model requested tool calls but did not name any.");
    }
    return {
      message: null,
      finish: "tool_calls",
      calls: produced.map((call, index) => ({
        id: `call-${String(index)}`,
        name: call.functionName,
        arguments: argumentsOf(call.functionName, call.params),
      })),
    };
  }
  if (stop !== "eogToken" && stop !== "stopGenerationTrigger" && stop !== "customStopTrigger") {
    throw new Error(`The local model stopped with ${stop}.`);
  }
  if (produced.length > 0) {
    throw new Error("The local model returned function calls without a function-call stop.");
  }
  const text = generation.response.trim();
  return { message: text.length > 0 ? text : null, finish: "stop", calls: [] };
}

export function functionDefinitions(
  tools: readonly Json[],
): Readonly<Record<string, FunctionDefinition>> | undefined {
  if (tools.length === 0) {
    return undefined;
  }
  const functions: { [name: string]: FunctionDefinition } = {};
  for (const tool of tools) {
    if (!isRecord(tool) || typeof tool.name !== "string" || tool.name.length === 0) {
      throw new Error("A local tool definition is missing a name.");
    }
    if (tool.name in functions) {
      throw new Error(`Tool ${tool.name} is defined more than once.`);
    }
    const schema = tool.inputSchema;
    if (!isRecord(schema) || schema.type !== "object") {
      throw new Error(
        `Tool ${tool.name} does not have an object schema this adapter can constrain.`,
      );
    }
    const description = typeof tool.description === "string" ? tool.description : undefined;
    functions[tool.name] = {
      ...(description === undefined ? {} : { description }),
      params: asJson(schema),
    };
  }
  return functions;
}

function argumentsOf(name: string, params: unknown): { readonly [key: string]: Json } {
  let value: Json;
  try {
    value = asJson(params ?? {});
  } catch {
    throw new Error(`The local model returned arguments for ${name} that are not JSON.`);
  }
  if (!isRecord(value)) {
    throw new Error(`The local model returned arguments for ${name} that are not an object.`);
  }
  return value;
}

function committedCalls(value: unknown): readonly {
  readonly id: string;
  readonly name: string;
  readonly arguments: { readonly [key: string]: Json };
}[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error("An assistant turn has a calls value that is not an array.");
  }
  return value.map((call, index) => {
    if (!isRecord(call) || typeof call.name !== "string" || call.name.length === 0) {
      throw new Error("A committed function call is missing a name.");
    }
    const id =
      typeof call.id === "string" && call.id.length > 0 ? call.id : `call-${String(index)}`;
    const args = argumentsOf(call.name, call.arguments);
    return { id, name: call.name, arguments: args };
  });
}

function recordAt(messages: readonly Json[], index: number): { readonly [key: string]: unknown } {
  const message = messages[index];
  if (!isRecord(message) || typeof message.role !== "string") {
    throw new Error("A model history entry is not a message.");
  }
  return message;
}

function stringField(record: { readonly [key: string]: unknown }, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`A model history message is missing ${key}.`);
  }
  return value;
}

function tokenUsage(
  inputTokens: number | undefined,
  outputTokens: number | undefined,
): ModelDecision["usage"] {
  if (inputTokens === undefined && outputTokens === undefined) {
    return undefined;
  }
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
  };
}

function cancelled(): Error {
  const error = new Error("Local model call cancelled.");
  error.name = "AbortError";
  return error;
}

interface LoadedModel {
  createContext: (options: { contextSize: number }) => Promise<ModelContext>;
  dispose?: () => Promise<void>;
}

interface ModelContext {
  getSequence: () => {
    tokenMeter?: { readonly usedInputTokens: number; readonly usedOutputTokens: number };
  };
  dispose?: () => Promise<void>;
}

interface LlamaApi {
  LlamaChat: new (options: { contextSequence: unknown; chatWrapper: unknown }) => {
    generateResponse: (
      history: readonly ChatTurn[],
      options: { [key: string]: unknown },
    ) => Promise<NativeGeneration>;
    dispose: () => void;
  };
  QwenChatWrapper: new (options: { variation: "3"; thoughts: "discourage" }) => unknown;
  resolveChatWrapper: (model: LoadedModel, options: unknown) => unknown;
}

async function loadRuntime(modelPath: string): Promise<{ model: LoadedModel; llama: LlamaApi }> {
  const load = new Function("specifier", "return import(specifier)") as (
    specifier: string,
  ) => Promise<unknown>;
  const imported = (await load("node-llama-cpp").catch(() => {
    throw new Error(
      "The local GGUF adapter needs node-llama-cpp installed in examples/document-agent. No cloud model is used.",
    );
  })) as LlamaApi & {
    getLlama: () => Promise<{
      loadModel: (options: { modelPath: string }) => Promise<LoadedModel>;
    }>;
  };
  const llama = await imported.getLlama();
  return { model: await llama.loadModel({ modelPath }), llama: imported };
}

function llamaGenerator(api: LlamaApi, model: LoadedModel, modelPath: string): NativeGenerator {
  return {
    async generate(history, functions, signal) {
      const context = await model.createContext({ contextSize: CONTEXT_SIZE });
      try {
        const sequence = context.getSequence();
        const chat = new api.LlamaChat({
          contextSequence: sequence,
          chatWrapper: chatWrapper(api, model, modelPath),
        });
        try {
          const generation = await chat.generateResponse(history, {
            ...(functions === undefined
              ? {}
              : {
                  functions,
                  documentFunctionParams: true,
                  maxParallelFunctionCalls: 1,
                }),
            maxTokens: MAX_TOKENS,
            temperature: 0,
            seed: 1,
            budgets: { thoughtTokens: 0 },
            signal,
            contextShift: {
              strategy() {
                throw new Error("The conversation does not fit in the local context window.");
              },
            },
          });
          const meter = sequence.tokenMeter;
          return {
            generation,
            ...(meter === undefined
              ? {}
              : {
                  inputTokens: meter.usedInputTokens,
                  outputTokens: meter.usedOutputTokens,
                }),
          };
        } finally {
          chat.dispose();
        }
      } finally {
        await context.dispose?.();
      }
    },
  };
}

function chatWrapper(api: LlamaApi, model: LoadedModel, modelPath: string): unknown {
  if (modelPath.toLowerCase().includes("qwen3")) {
    return new api.QwenChatWrapper({ variation: "3", thoughts: "discourage" });
  }
  const resolved = api.resolveChatWrapper(model, {
    customWrapperSettings: { qwen: { thoughts: "discourage" } },
  });
  if (resolved == null) {
    throw new Error("This GGUF file has no chat wrapper. No cloud model is used.");
  }
  return resolved;
}
