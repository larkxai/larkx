export interface Question {
  readonly expect: string;
  readonly absent: boolean;
  readonly decoys?: readonly string[];
  readonly prompt?: string;
}

export interface Score {
  readonly tp: number;
  readonly fp: number;
  readonly fn: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly schemaValid: boolean | null;
  readonly proseHit: boolean;
  readonly invented: readonly unknown[] | number;
  readonly incorrect: number;
  readonly missing: number;
}

export function normalize(value: unknown): string;
export function visible(text: unknown): string;
export function firstObject(text: unknown): string | undefined;
export function blank(value: unknown): boolean;
export function personHit(expected: unknown, actual: unknown): boolean;
export function textHit(expected: unknown, actual: unknown): boolean;
export function scoreAnswer(question: Question, text: string): Score;
export function scoreJsonAnswer(question: Question, text: string): Score;
export function scoreLines(expectedLines: readonly string[], actualLines: readonly string[]): Score;
export function coreComplete(
  expectedTasks: readonly {
    readonly person: string;
    readonly action: string;
    readonly deadline: string;
    readonly amount?: string;
  }[],
  actualTasks: readonly object[],
): boolean;
export function amountFindings(
  expectedTasks: readonly {
    readonly person: string;
    readonly action: string;
    readonly deadline: string;
    readonly amount?: string;
  }[],
  actualTasks: readonly object[],
): {
  readonly absent: number;
  readonly invented: number;
  readonly present: number;
  readonly wrong: number;
  readonly omitted: number;
  readonly unmatched: number;
  readonly extra: number;
};
export function scoreTasks(
  expectedTasks: readonly {
    readonly person: string;
    readonly action: string;
    readonly deadline: string;
    readonly amount: string;
    readonly line?: string;
  }[],
  actualTasks: readonly object[],
): Score;
export function scoreScalar(
  expected: { readonly person: string; readonly action: string; readonly deadline: string } | null,
  params: object | null,
): Score | null;
export function f1(precision: number, recall: number): number;
