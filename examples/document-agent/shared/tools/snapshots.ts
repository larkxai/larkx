import { createMemoryDocuments, type DocumentLibrary, type StoredDocument } from "./library.js";

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SnapshotError";
  }
}

export interface DocumentSnapshotStore {
  capture(runId: string, documents: readonly StoredDocument[]): void;
  alias(runId: string, sourceRunId: string): void;
  libraryFor(runId: string): DocumentLibrary;
  has(runId: string): boolean;
}

export function createMemorySnapshotStore(): DocumentSnapshotStore {
  const snapshots = new Map<string, readonly StoredDocument[]>();
  return {
    capture(runId, documents) {
      if (snapshots.has(runId)) {
        return;
      }
      snapshots.set(
        runId,
        documents.map((document) => ({ name: document.name, text: document.text })),
      );
    },
    alias(runId, sourceRunId) {
      if (snapshots.has(runId)) {
        return;
      }
      const source = snapshots.get(sourceRunId);
      if (source === undefined) {
        throw new SnapshotError(`Document snapshot for ${sourceRunId} is missing.`);
      }
      snapshots.set(
        runId,
        source.map((document) => ({ name: document.name, text: document.text })),
      );
    },
    libraryFor(runId) {
      const documents = snapshots.get(runId);
      if (documents === undefined) {
        throw new SnapshotError(`Document snapshot for ${runId} is missing.`);
      }
      return createMemoryDocuments(documents);
    },
    has(runId) {
      return snapshots.has(runId);
    },
  };
}

export function createCallbackSnapshotStore(
  readText: (runId: string) => string | null,
  writeText: (runId: string, text: string) => void,
): DocumentSnapshotStore {
  return {
    capture(runId, documents) {
      if (readText(runId) !== null) {
        return;
      }
      writeText(runId, JSON.stringify(documents));
    },
    alias(runId, sourceRunId) {
      if (readText(runId) !== null) {
        return;
      }
      const source = readText(sourceRunId);
      if (source === null) {
        throw new SnapshotError(`Document snapshot for ${sourceRunId} is missing.`);
      }
      decodeSnapshot(sourceRunId, source);
      writeText(runId, source);
    },
    libraryFor(runId) {
      const text = readText(runId);
      if (text === null) {
        throw new SnapshotError(`Document snapshot for ${runId} is missing.`);
      }
      return createMemoryDocuments(decodeSnapshot(runId, text));
    },
    has(runId) {
      return readText(runId) !== null;
    },
  };
}

export function childRunIds(
  events: readonly { readonly type?: string; readonly payload: unknown }[],
): string[] {
  const ids: string[] = [];
  for (const event of events) {
    const payload = event.payload;
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      continue;
    }
    const record = payload as { readonly kind?: unknown; readonly childRunId?: unknown };
    if (
      event.type === "STEP_STARTED" &&
      record.kind === "agent" &&
      typeof record.childRunId === "string"
    ) {
      ids.push(record.childRunId);
    }
  }
  return ids;
}

function decodeSnapshot(runId: string, text: string): StoredDocument[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new SnapshotError(`Document snapshot for ${runId} is corrupted.`);
  }
  if (!Array.isArray(parsed)) {
    throw new SnapshotError(`Document snapshot for ${runId} is corrupted.`);
  }
  return parsed.map((item) => {
    if (typeof item !== "object" || item === null) {
      throw new SnapshotError(`Document snapshot for ${runId} is corrupted.`);
    }
    const record = item as { name?: unknown; text?: unknown };
    if (
      typeof record.name !== "string" ||
      record.name.trim().length === 0 ||
      typeof record.text !== "string" ||
      record.text.includes("\u0000")
    ) {
      throw new SnapshotError(`Document snapshot for ${runId} is corrupted.`);
    }
    return { name: record.name, text: record.text };
  });
}
