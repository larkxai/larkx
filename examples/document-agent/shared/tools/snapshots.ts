import { createMemoryDocuments, type DocumentLibrary, type StoredDocument } from "./library.js";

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
      if (source !== undefined) {
        snapshots.set(
          runId,
          source.map((document) => ({ name: document.name, text: document.text })),
        );
      }
    },
    libraryFor(runId) {
      return createMemoryDocuments(snapshots.get(runId) ?? []);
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
      if (source !== null) {
        writeText(runId, source);
      }
    },
    libraryFor(runId) {
      return createMemoryDocuments(decodeSnapshot(readText(runId)));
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

function decodeSnapshot(text: string | null): StoredDocument[] {
  if (text === null || text.trim().length === 0) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.flatMap((item) => {
      if (typeof item !== "object" || item === null) {
        return [];
      }
      const record = item as { name?: unknown; text?: unknown };
      return typeof record.name === "string" &&
        typeof record.text === "string" &&
        !record.text.includes("\u0000")
        ? [{ name: record.name, text: record.text }]
        : [];
    });
  } catch {
    return [];
  }
}
