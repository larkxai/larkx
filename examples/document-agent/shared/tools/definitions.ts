import { asJson, isRecord, type Json } from "../json.js";
import {
  listDocumentsSchema,
  readDocumentSchema,
  readSavedSchema,
  saveChecklistSchema,
  type ObjectSchema,
} from "../schemas/index.js";
import { readStored, type ResultLibrary } from "./library.js";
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
  return withFeedback([
    {
      name: "list_documents",
      description: "List the documents attached to this run.",
      effects: "pure",
      schema: listDocumentsSchema,
      handler: (_input, context) => ({
        documents: snapshots
          .libraryFor(context.runId)
          .list()
          .map((item) => ({ name: item.name })),
      }),
    },
    {
      name: "read_document",
      description: "Read one attached document by its file name.",
      effects: "pure",
      schema: readDocumentSchema,
      handler: (input, context) => {
        const name = requiredString(input, "name");
        const library = snapshots.libraryFor(context.runId);
        const read = library.read(name);
        if (!read.ok) {
          const names = library.list().map((item) => item.name);
          throw new GroundingError(
            names.length === 0 ? read.error : `${read.error} Use one of: ${names.join(", ")}.`,
          );
        }
        const stored = readStored({ name: read.name, text: read.text });
        if (!stored.ok) {
          throw new GroundingError(stored.error);
        }
        return { name: stored.name, text: stored.text };
      },
    },
  ]);
}

export function taskToolDefinitions(
  results: ResultLibrary,
  snapshots: DocumentSnapshotStore,
): readonly ToolDefinition[] {
  return withFeedback([
    {
      name: "save_checklist",
      description: "Save a checklist on this device. Copy each item from the document.",
      effects: "idempotent",
      schema: saveChecklistSchema,
      handler: (input, context) => {
        const title = requiredString(input, "title");
        const texts = arrayOf(input, "items").map((item) => requiredString(item, "text").trim());
        if (texts.length === 0) {
          throw new GroundingError("Add at least one checklist item copied from the document.");
        }
        const corpus = snapshotText(snapshots, context.runId);
        for (const text of texts) {
          if (!corpus.includes(text)) {
            throw new GroundingError(checklistError(corpus, text));
          }
        }
        const items = texts.map((text, index) => ({ priority: index + 1, text }));
        const existing = results.list().find((record) => sameChecklist(record, title, texts));
        if (existing !== undefined) {
          return { saved: true, duplicate: true, id: existing.id, title, items };
        }
        const saved = results.save("checklist", context.operationId, { title, items });
        return { ...saved, title, items };
      },
    },
    {
      name: "read_saved_result",
      description: "Read the checklist saved on this device.",
      effects: "pure",
      schema: readSavedSchema,
      handler: () => {
        const record = results.read("checklist");
        return record === null
          ? { found: false }
          : { found: true, id: record.id, body: asJson(record.body) };
      },
    },
  ]);
}

function sameChecklist(
  record: { readonly kind: string; readonly id: string; readonly body: unknown },
  title: string,
  texts: readonly string[],
): boolean {
  if (record.kind !== "checklist" || !isRecord(record.body)) {
    return false;
  }
  if (record.body.title !== title || !Array.isArray(record.body.items)) {
    return false;
  }
  const saved = record.body.items.flatMap((item) =>
    isRecord(item) && typeof item.text === "string" ? [item.text] : [],
  );
  return saved.length === texts.length && saved.every((text, index) => text === texts[index]);
}

function snapshotText(snapshots: DocumentSnapshotStore, runId: string): string {
  const library = snapshots.libraryFor(runId);
  return library
    .list()
    .map((item) => {
      const read = library.read(item.name);
      return read.ok ? read.text : "";
    })
    .join("\n");
}

function checklistError(corpus: string, text: string): string {
  const sample = corpus
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("- "));
  const hint =
    sample === undefined
      ? "Copy a sentence from the document."
      : `Copy a line such as: ${sample.replace(/^-\s*/, "")}`;
  return `Checklist item is not in the attached documents: ${text}. ${hint}`;
}

function withFeedback(tools: readonly ToolDefinition[]): readonly ToolDefinition[] {
  return tools.map((tool) => ({
    ...tool,
    handler(input, context) {
      try {
        return tool.handler(input, context);
      } catch (error) {
        if (error instanceof GroundingError) {
          return { ok: false, error: error.message };
        }
        throw error;
      }
    },
  }));
}

class GroundingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GroundingError";
  }
}

function requiredString(value: Json | unknown, key: string): string {
  const item = recordOf(value)[key];
  if (typeof item !== "string" || item.trim().length === 0) {
    throw new GroundingError(`${key} must be a non-empty string.`);
  }
  return item;
}

function arrayOf(value: Json, key: string): readonly Json[] {
  const item = recordOf(value)[key];
  if (!Array.isArray(item)) {
    throw new GroundingError(`${key} must be an array.`);
  }
  return item;
}

function recordOf(value: Json | unknown): { readonly [key: string]: unknown } {
  if (!isRecord(value)) {
    throw new GroundingError("Tool input must be an object.");
  }
  return value;
}
