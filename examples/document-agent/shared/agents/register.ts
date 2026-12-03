import type { Json } from "../json.js";
import {
  ACTION_INSTRUCTIONS,
  AGENT_DESCRIPTIONS,
  DEADLINE_INSTRUCTIONS,
  DOCUMENT_INSTRUCTIONS,
  FINANCIAL_INSTRUCTIONS,
  ORCHESTRATOR_INSTRUCTIONS,
} from "../prompts/index.js";
import { taskSchema, type ObjectSchema } from "../schemas/index.js";
import {
  actionToolDefinitions,
  deadlineToolDefinitions,
  documentToolDefinitions,
  financialToolDefinitions,
  type ToolCallContext,
  type ToolDefinition,
} from "../tools/definitions.js";
import type { ResultLibrary } from "../tools/library.js";
import type { DocumentSnapshotStore } from "../tools/snapshots.js";
import {
  ACTION_AGENT,
  DEADLINE_AGENT,
  DOCUMENT_AGENT,
  FINANCIAL_AGENT,
  ORCHESTRATOR,
} from "./names.js";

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
  const delegate = (name: keyof typeof AGENT_DESCRIPTIONS) => ({
    name,
    version: 1 as const,
    description: AGENT_DESCRIPTIONS[name],
    schema: taskSchema,
  });
  return [
    {
      name: DOCUMENT_AGENT,
      version: 1,
      instructions: DOCUMENT_INSTRUCTIONS,
      tools: documentToolDefinitions(snapshots),
      maxIterations: 8,
      maxToolCalls: 12,
      maxContextChars: 12_000,
      delegates: [],
    },
    {
      name: FINANCIAL_AGENT,
      version: 1,
      instructions: FINANCIAL_INSTRUCTIONS,
      tools: financialToolDefinitions(snapshots),
      maxIterations: 8,
      maxToolCalls: 12,
      maxContextChars: 16_000,
      delegates: [],
    },
    {
      name: DEADLINE_AGENT,
      version: 1,
      instructions: DEADLINE_INSTRUCTIONS,
      tools: deadlineToolDefinitions(snapshots),
      maxIterations: 10,
      maxToolCalls: 16,
      maxContextChars: 16_000,
      delegates: [],
    },
    {
      name: ACTION_AGENT,
      version: 1,
      instructions: ACTION_INSTRUCTIONS,
      tools: actionToolDefinitions(results, snapshots),
      maxIterations: 8,
      maxToolCalls: 12,
      maxContextChars: 20_000,
      delegates: [],
    },
    {
      name: ORCHESTRATOR,
      version: 1,
      instructions: ORCHESTRATOR_INSTRUCTIONS,
      tools: [],
      maxIterations: 10,
      maxToolCalls: 8,
      maxContextChars: 20_000,
      delegates: [
        delegate(DOCUMENT_AGENT),
        delegate(FINANCIAL_AGENT),
        delegate(DEADLINE_AGENT),
        delegate(ACTION_AGENT),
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
): { readonly orchestrator: TAgent; readonly agents: readonly BoundAgent<TAgent>[] } {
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
  const orchestrator = agents.find((agent) => agent.name === ORCHESTRATOR);
  if (orchestrator === undefined) {
    throw new Error("Orchestrator was not registered.");
  }
  return { orchestrator: orchestrator.agent, agents };
}
