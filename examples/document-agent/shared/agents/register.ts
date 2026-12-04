import type { Json } from "../json.js";
import { DOCUMENT_INSTRUCTIONS, TASK_DESCRIPTION, TASK_INSTRUCTIONS } from "../prompts/index.js";
import { taskSchema, type ObjectSchema } from "../schemas/index.js";
import {
  documentToolDefinitions,
  taskToolDefinitions,
  type ToolCallContext,
  type ToolDefinition,
} from "../tools/definitions.js";
import type { ResultLibrary } from "../tools/library.js";
import type { DocumentSnapshotStore } from "../tools/snapshots.js";
import { DOCUMENT_AGENT, TASK_AGENT } from "./names.js";

export interface AgentPlan {
  readonly name: string;
  readonly version: 1;
  readonly instructions: string;
  readonly tools: readonly ToolDefinition[];
  readonly maxIterations: number;
  readonly maxToolCalls: number;
  readonly maxContextChars: number;
  readonly delegates: readonly {
    readonly name: string;
    readonly version: 1;
    readonly description: string;
    readonly schema: ObjectSchema;
  }[];
}

export interface BoundAgent<TAgent> {
  readonly name: string;
  readonly agent: TAgent;
}

export function documentAgentPlans(
  snapshots: DocumentSnapshotStore,
  results: ResultLibrary,
): readonly AgentPlan[] {
  return [
    {
      name: TASK_AGENT,
      version: 1,
      instructions: TASK_INSTRUCTIONS,
      tools: taskToolDefinitions(results, snapshots),
      maxIterations: 4,
      maxToolCalls: 3,
      maxContextChars: 8_000,
      delegates: [],
    },
    {
      name: DOCUMENT_AGENT,
      version: 1,
      instructions: DOCUMENT_INSTRUCTIONS,
      tools: documentToolDefinitions(snapshots),
      maxIterations: 6,
      maxToolCalls: 6,
      maxContextChars: 12_000,
      delegates: [
        {
          name: TASK_AGENT,
          version: 1,
          description: TASK_DESCRIPTION,
          schema: taskSchema,
        },
      ],
    },
  ];
}

export interface RuntimeBinders<TTool, TLocal, TAgent> {
  readonly model: {
    readonly id: string;
    readonly model: string;
    readonly capabilities?: { readonly toolCalling?: boolean };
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
  };
  readonly defineTool: (tool: ToolDefinition) => TTool;
  readonly localAgent: (
    agent: { readonly name: string; readonly version: number },
    options: { readonly description: string; readonly schema: ObjectSchema },
  ) => TLocal;
  readonly createAgent: (options: {
    readonly name: string;
    readonly version: number;
    readonly instructions: string;
    readonly model: RuntimeBinders<TTool, TLocal, TAgent>["model"];
    readonly tools: readonly TTool[];
    readonly agents: readonly TLocal[];
    readonly maxIterations: number;
    readonly maxToolCalls: number;
    readonly maxContextChars: number;
  }) => TAgent;
}

export function bindDocumentAgents<TTool, TLocal, TAgent>(
  snapshots: DocumentSnapshotStore,
  results: ResultLibrary,
  binders: RuntimeBinders<TTool, TLocal, TAgent>,
): { readonly documentAgent: TAgent; readonly agents: readonly BoundAgent<TAgent>[] } {
  const agents = documentAgentPlans(snapshots, results).map((plan) => ({
    name: plan.name,
    agent: binders.createAgent({
      name: plan.name,
      version: plan.version,
      instructions: plan.instructions,
      model: binders.model,
      tools: plan.tools.map((tool) =>
        binders.defineTool({
          ...tool,
          handler: (input, context) => tool.handler(input, context as ToolCallContext),
        }),
      ),
      agents: plan.delegates.map((delegate) => binders.localAgent(delegate, delegate)),
      maxIterations: plan.maxIterations,
      maxToolCalls: plan.maxToolCalls,
      maxContextChars: plan.maxContextChars,
    }),
  }));
  const documentAgent = agents.find((agent) => agent.name === DOCUMENT_AGENT);
  if (documentAgent === undefined) {
    throw new Error("Document agent was not registered.");
  }
  return { documentAgent: documentAgent.agent, agents };
}
