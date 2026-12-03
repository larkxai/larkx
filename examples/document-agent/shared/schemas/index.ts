import type { Json } from "../json.js";

export interface ObjectSchema {
  readonly type: "object";
  readonly properties?: { readonly [key: string]: Json };
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
}

const empty: ObjectSchema = { type: "object", properties: {}, additionalProperties: false };

export const taskSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    task: { type: "string" },
    context: { type: "string" },
  },
  required: ["task"],
};

export const listDocumentsSchema = empty;

export const readDocumentSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: { name: { type: "string" } },
  required: ["name"],
};

const submittedFact: Json = {
  type: "object",
  additionalProperties: false,
  properties: {
    label: { type: "string" },
    quote: { type: "string" },
    source: { type: "string" },
  },
  required: ["label", "quote", "source"],
};

const submittedDocument: Json = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: { type: "string" },
    facts: { type: "array", items: submittedFact },
  },
  required: ["name", "facts"],
};

export const submitFactsSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    documents: { type: "array", items: submittedDocument },
  },
  required: ["documents"],
};

export const searchDocumentSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: { name: { type: "string" }, query: { type: "string" } },
  required: ["name", "query"],
};

export const calculateSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: { expression: { type: "string" } },
  required: ["expression"],
};

export const convertPeriodSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    amount: { type: "number" },
    from: { type: "string", enum: ["day", "week", "month", "year"] },
    to: { type: "string", enum: ["day", "week", "month", "year"] },
  },
  required: ["amount", "from", "to"],
};

const budgetItem: Json = {
  type: "object",
  additionalProperties: false,
  properties: {
    label: { type: "string" },
    amount: { type: "number" },
    cadence: { type: "string", enum: ["monthly", "one-time"] },
    availableOn: { type: "string" },
    dueOn: { type: "string" },
    currency: { type: "string", enum: ["EUR", "USD"] },
    source: { type: "string" },
  },
  required: ["label", "amount", "cadence"],
};

export const calculateBudgetSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    income: { type: "array", items: budgetItem },
    expenses: { type: "array", items: budgetItem },
  },
  required: ["income", "expenses"],
};

export const parseDateSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: { value: { type: "string" } },
  required: ["value"],
};

export const compareDatesSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: { left: { type: "string" }, right: { type: "string" } },
  required: ["left", "right"],
};

export const daysBetweenSchema = compareDatesSchema;

const checklistItem: Json = {
  type: "object",
  additionalProperties: false,
  properties: {
    priority: { type: "integer" },
    text: { type: "string" },
    source: { type: "string" },
  },
  required: ["priority", "text", "source"],
};

export const saveChecklistSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string" },
    items: { type: "array", items: checklistItem },
  },
  required: ["title", "items"],
};

export const saveReportSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: { title: { type: "string" }, body: { type: "string" } },
  required: ["title", "body"],
};

export const readSavedSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["checklist", "report"] },
    operationId: { type: "string" },
  },
  required: ["kind"],
};
