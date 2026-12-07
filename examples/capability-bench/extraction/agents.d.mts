export interface TransferModel {
  readonly id: string;
  readonly model: string;
  readonly capabilities: { readonly toolCalling: boolean };
  complete(
    request: {
      readonly messages: readonly {
        readonly role: string;
        readonly content?: string;
      }[];
      readonly tools?: readonly object[];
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

export interface RunCaseOptions {
  readonly architecture: string;
  readonly fixtureId: string;
  readonly database: string;
  readonly model: TransferModel;
  readonly failSave?: boolean;
  readonly resume?: string;
  readonly interrupt?: string;
}

export interface RunCaseResult {
  readonly status: string;
  readonly childId: string | null;
  readonly saves: number;
  readonly child: { readonly f1: number };
  readonly parent: { readonly transfer: number | null };
}

export function runCase(options: RunCaseOptions): Promise<RunCaseResult>;
