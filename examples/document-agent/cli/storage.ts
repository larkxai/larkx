import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";

import type { ResultLibrary, SavedRecord, StoredDocument } from "../shared/tools/library.js";
import {
  createCallbackSnapshotStore,
  type DocumentSnapshotStore,
} from "../shared/tools/snapshots.js";

export function createFileResults(directory: string): ResultLibrary {
  mkdirSync(directory, { recursive: true });
  return {
    save(kind, operationId, body) {
      const path = join(directory, `${kind}-${safeId(operationId)}.json`);
      if (existsSync(path)) {
        return { saved: true, duplicate: true, id: operationId };
      }
      const temporary = `${path}.partial`;
      writeFileSync(temporary, JSON.stringify({ kind, id: operationId, body }));
      renameSync(temporary, path);
      return { saved: true, duplicate: false, id: operationId };
    },
    read(kind, operationId) {
      if (operationId !== undefined) {
        const path = join(directory, `${kind}-${safeId(operationId)}.json`);
        return existsSync(path) ? readRecord(path) : null;
      }
      const matches = readdirSync(directory)
        .filter((name) => name.startsWith(`${kind}-`) && name.endsWith(".json"))
        .sort();
      const latest = matches[matches.length - 1];
      return latest === undefined ? null : readRecord(join(directory, latest));
    },
    list() {
      return readdirSync(directory)
        .filter((name) => name.endsWith(".json") && !name.endsWith(".partial"))
        .sort()
        .map((name) => readRecord(join(directory, name)));
    },
  };
}

export function createRunSnapshots(directory: string): DocumentSnapshotStore {
  mkdirSync(directory, { recursive: true });
  return createCallbackSnapshotStore(
    (runId) => {
      const path = join(directory, `${safeId(runId)}.json`);
      return existsSync(path) ? readFileSync(path, "utf8") : null;
    },
    (runId, text) => {
      writeImmutableFile(join(directory, `${safeId(runId)}.json`), text);
    },
  );
}

export function rememberDocuments(path: string, documents: readonly StoredDocument[]): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(documents));
}

export function recallDocuments(path: string): StoredDocument[] {
  if (!existsSync(path)) {
    return [];
  }
  const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed.flatMap((item) => {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const record = item as { name?: unknown; text?: unknown };
    return typeof record.name === "string" && typeof record.text === "string"
      ? [{ name: record.name, text: record.text }]
      : [];
  });
}

function readRecord(path: string): SavedRecord {
  const parsed = JSON.parse(readFileSync(path, "utf8")) as {
    kind: "checklist" | "report";
    id: string;
    body: unknown;
  };
  return parsed;
}

export function writeImmutableFile(path: string, text: string): void {
  if (existsSync(path)) {
    return;
  }
  const temporary = `${path}.${process.pid}.partial`;
  const file = openSync(temporary, "w");
  try {
    writeSync(file, text);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  try {
    linkSync(temporary, path);
  } catch (error) {
    if (!existsSync(path)) {
      throw error;
    }
  } finally {
    if (existsSync(temporary)) {
      unlinkSync(temporary);
    }
  }
}

function safeId(value: string): string {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(value)) {
    throw new Error("Refusing to use an operation id that is not a file token.");
  }
  return value;
}
