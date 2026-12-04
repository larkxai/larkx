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
  },
  required: ["task"],
};

export const listDocumentsSchema: ObjectSchema = {
  type: "object",
  properties: {},
  additionalProperties: true,
};

export const readDocumentSchema: ObjectSchema = {
  type: "object",
  additionalProperties: false,
  properties: { name: { type: "string" } },
  required: ["name"],
};

const checklistItem: Json = {
  type: "object",
  additionalProperties: false,
  properties: { text: { type: "string" } },
  required: ["text"],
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

export const readSavedSchema = empty;
