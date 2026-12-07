export interface PolicyModel {
  readonly id: string;
  readonly model: string;
  readonly capabilities: { readonly toolCalling: boolean };
  stats(): {
    readonly inferences: number;
    readonly invalid: number;
    readonly unnecessary: number;
    readonly rejected: number;
    readonly stops: number;
    readonly input: number;
    readonly output: number;
  };
  complete(
    request: {
      readonly messages: readonly {
        readonly role: string;
        readonly name?: string;
        readonly content?: string;
      }[];
    },
    context?: { readonly signal?: AbortSignal },
  ): Promise<{
    readonly message: string | null;
    readonly finish: "stop" | "tool_calls" | "length" | "error";
    readonly calls: readonly {
      readonly id: string;
      readonly name: string;
      readonly arguments: { readonly [key: string]: unknown };
    }[];
  }>;
}

export interface PolicyRow {
  readonly status: string;
  readonly message: string;
  readonly saves: number;
  readonly generations: number;
  readonly unnecessary: number;
  readonly invalidToolCalls: number;
  readonly rejectedOutputs: number;
  readonly rejectedSaves: number;
  readonly terminalStops: number;
  readonly overwrites: number;
  readonly strict: {
    readonly first: number | null;
    readonly firstSuccess: number | null;
    readonly best: number | null;
    readonly final: number | null;
  };
  readonly core: {
    readonly first: boolean;
    readonly firstSuccess: boolean;
    readonly best: boolean;
    readonly final: boolean;
  };
  readonly amounts: {
    readonly absent: number;
    readonly invented: number;
    readonly present: number;
    readonly wrong: number;
    readonly omitted: number;
    readonly unmatched: number;
    readonly extra: number;
  };
  readonly finalTasks: readonly {
    readonly person?: string;
    readonly action?: string;
    readonly deadline?: string;
    readonly amount?: string;
  }[];
}

export function exactJson(text: string): { readonly [key: string]: unknown } | undefined;
export function copyChecklist(
  value: unknown,
  optionalAmount: boolean,
): { readonly tasks: readonly { readonly [key: string]: string }[] } | null;
export function createPolicyModel(options: {
  readonly policy: string;
  readonly optionalAmount?: boolean;
  readonly modelPath?: string;
  readonly complete?: PolicyModel["complete"];
  readonly generateText?: (
    history: readonly { readonly type: string; readonly text: string }[],
    signal?: AbortSignal,
  ) => Promise<{
    readonly response: string;
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly shifted?: boolean;
  }>;
}): PolicyModel;
export function runPolicy(options: {
  readonly model: PolicyModel;
  readonly policy: string;
  readonly fixtureId: string;
  readonly database: string;
  readonly optionalAmount?: boolean;
  readonly resume?: string;
  readonly interrupt?: string;
}): Promise<PolicyRow>;
