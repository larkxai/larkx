import { asJson, isRecord, type Json } from "../json.js";
import {
  calculateBudgetSchema,
  calculateSchema,
  compareDatesSchema,
  convertPeriodSchema,
  daysBetweenSchema,
  listDocumentsSchema,
  parseDateSchema,
  readDocumentSchema,
  readSavedSchema,
  saveChecklistSchema,
  saveReportSchema,
  searchDocumentSchema,
  type ObjectSchema,
} from "../schemas/index.js";
import {
  computeBudget,
  convertPeriod,
  daysBetween,
  evaluateExpression,
  parseDate,
  type BudgetInput,
  type BudgetItem,
  type Cadence,
} from "./analyze.js";
import type { ResultLibrary } from "./library.js";
import type { DocumentSnapshotStore } from "./snapshots.js";

export interface ToolCallContext {
  readonly operationId: string;
  readonly runId: string;
}

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly effects: "pure" | "idempotent" | "non-idempotent";
  readonly schema: ObjectSchema;
  readonly handler: (input: Json, context: ToolCallContext) => Json | Promise<Json>;
}

export function documentToolDefinitions(
  snapshots: DocumentSnapshotStore,
): readonly ToolDefinition[] {
  return [
    {
      name: "list_documents",
      description: "List the documents snapshotted for this run.",
      effects: "pure",
      schema: listDocumentsSchema,
      handler: (_input, context) => ({
        documents: snapshots
          .libraryFor(context.runId)
          .list()
          .map((item) => ({ name: item.name, bytes: item.bytes })),
      }),
    },
    {
      name: "read_document",
      description: "Read one document from this run's snapshot.",
      effects: "pure",
      schema: readDocumentSchema,
      handler: (input, context) => {
        const name = requiredString(input, "name");
        const result = snapshots.libraryFor(context.runId).read(name);
        return result.ok
          ? { ok: true, name, text: result.text }
          : { ok: false, name, error: result.error };
      },
    },
    {
      name: "search_document",
      description: "Find lines in one snapshotted local document.",
      effects: "pure",
      schema: searchDocumentSchema,
      handler: (input, context) => ({
        matches: snapshots
          .libraryFor(context.runId)
          .search(requiredString(input, "name"), requiredString(input, "query"))
          .map((match) => ({ name: match.name, line: match.line, text: match.text })),
      }),
    },
  ];
}

export function financialToolDefinitions(): readonly ToolDefinition[] {
  return [
    {
      name: "calculate",
      description: "Evaluate addition, subtraction, multiplication, and division.",
      effects: "pure",
      schema: calculateSchema,
      handler: (input) => ({ value: evaluateExpression(requiredString(input, "expression")) }),
    },
    {
      name: "convert_period",
      description: "Convert an amount between day, week, month, and year.",
      effects: "pure",
      schema: convertPeriodSchema,
      handler: (input) => {
        const record = recordOf(input);
        return {
          value: convertPeriod(
            requiredNumber(record, "amount"),
            requiredString(record, "from"),
            requiredString(record, "to"),
          ),
        };
      },
    },
    {
      name: "calculate_budget",
      description: "Total income and expenses and report obligations dated before income.",
      effects: "pure",
      schema: calculateBudgetSchema,
      handler: (input) => asJson(computeBudget(readBudget(input))),
    },
  ];
}

export function deadlineToolDefinitions(): readonly ToolDefinition[] {
  return [
    {
      name: "parse_date",
      description: "Parse a calendar date into YYYY-MM-DD.",
      effects: "pure",
      schema: parseDateSchema,
      handler: (input) => ({ iso: parseDate(requiredString(input, "value")) }),
    },
    {
      name: "compare_dates",
      description: "Compare two dates.",
      effects: "pure",
      schema: compareDatesSchema,
      handler: (input) => {
        const left = parseDate(requiredString(input, "left"));
        const right = parseDate(requiredString(input, "right"));
        const days = daysBetween(left, right);
        return { order: days < 0 ? "before" : days > 0 ? "after" : "same", days: Math.abs(days) };
      },
    },
    {
      name: "calculate_days_between",
      description: "Count days from the first date to the second.",
      effects: "pure",
      schema: daysBetweenSchema,
      handler: (input) => ({
        days: daysBetween(requiredString(input, "left"), requiredString(input, "right")),
      }),
    },
  ];
}

export function actionToolDefinitions(results: ResultLibrary): readonly ToolDefinition[] {
  return [
    {
      name: "save_checklist",
      description:
        "Save a prioritized checklist on this device. The same operation id is not written twice.",
      effects: "idempotent",
      schema: saveChecklistSchema,
      handler: (input, context) => {
        const saved = results.save("checklist", context.operationId, {
          title: requiredString(input, "title"),
          items: arrayOf(input, "items"),
        });
        return { ...saved, kind: "checklist" };
      },
    },
    {
      name: "save_report",
      description: "Save a report on this device. The same operation id is not written twice.",
      effects: "idempotent",
      schema: saveReportSchema,
      handler: (input, context) => {
        const saved = results.save("report", context.operationId, {
          title: requiredString(input, "title"),
          body: requiredString(input, "body"),
        });
        return { ...saved, kind: "report" };
      },
    },
    {
      name: "read_saved_result",
      description: "Read a checklist or report saved on this device.",
      effects: "pure",
      schema: readSavedSchema,
      handler: (input) => {
        const kind = requiredString(input, "kind");
        if (kind !== "checklist" && kind !== "report") {
          throw new Error("kind must be checklist or report.");
        }
        const operationId = optionalString(input, "operationId");
        const record = results.read(kind, operationId);
        return record === null
          ? { found: false, kind }
          : { found: true, kind, id: record.id, body: asJson(record.body) };
      },
    },
  ];
}

function readBudget(input: Json): BudgetInput {
  return {
    income: arrayOf(input, "income").map((item) => readBudgetItem(item)),
    expenses: arrayOf(input, "expenses").map((item) => readBudgetItem(item)),
  };
}

function readBudgetItem(value: Json): BudgetItem {
  const record = recordOf(value);
  const cadence = requiredString(record, "cadence");
  if (cadence !== "monthly" && cadence !== "one-time") {
    throw new Error("cadence must be monthly or one-time.");
  }
  const currency = optionalString(record, "currency");
  const availableOn = optionalString(record, "availableOn");
  const dueOn = optionalString(record, "dueOn");
  const source = optionalString(record, "source");
  return {
    label: requiredString(record, "label"),
    amount: requiredNumber(record, "amount"),
    cadence: cadence as Cadence,
    ...(availableOn === undefined ? {} : { availableOn }),
    ...(dueOn === undefined ? {} : { dueOn }),
    ...(currency === "EUR" || currency === "USD" ? { currency } : {}),
    ...(source === undefined ? {} : { source }),
  };
}

function recordOf(value: Json | unknown): { readonly [key: string]: Json } {
  if (!isRecord(value)) {
    throw new Error("Tool input must be an object.");
  }
  return asJson(value) as { readonly [key: string]: Json };
}

function requiredString(value: Json | unknown, key: string): string {
  const item = recordOf(value)[key];
  if (typeof item !== "string" || item.trim().length === 0) {
    throw new Error(`${key} must be a non-empty string.`);
  }
  return item;
}

function optionalString(value: Json | unknown, key: string): string | undefined {
  const item = recordOf(value)[key];
  return typeof item === "string" && item.length > 0 ? item : undefined;
}

function requiredNumber(value: { readonly [key: string]: Json }, key: string): number {
  const item = value[key];
  if (typeof item !== "number" || !Number.isFinite(item)) {
    throw new Error(`${key} must be a number.`);
  }
  return item;
}

function arrayOf(value: Json, key: string): readonly Json[] {
  const item = recordOf(value)[key];
  if (!Array.isArray(item)) {
    throw new Error(`${key} must be an array.`);
  }
  return item;
}
