import { decodeUtf8, extractPdfText } from "./pdf.js";

export interface StoredDocument {
  readonly name: string;
  readonly text: string;
}

export interface DocumentLibrary {
  list(): readonly { readonly name: string; readonly bytes: number }[];
  read(
    name: string,
  ):
    | { readonly ok: true; readonly name: string; readonly text: string }
    | { readonly ok: false; readonly name: string; readonly error: string };
  search(
    name: string,
    query: string,
  ): readonly { readonly name: string; readonly line: number; readonly text: string }[];
}

export interface SavedRecord {
  readonly kind: "checklist" | "report";
  readonly id: string;
  readonly body: unknown;
}

export interface ResultLibrary {
  save(
    kind: "checklist" | "report",
    operationId: string,
    body: unknown,
  ): { readonly saved: true; readonly duplicate: boolean; readonly id: string };
  read(kind: "checklist" | "report", operationId?: string): SavedRecord | null;
  list(): readonly SavedRecord[];
}

export function createMemoryDocuments(documents: readonly StoredDocument[]): DocumentLibrary {
  return {
    list: () => documents.map((document) => ({ name: document.name, bytes: document.text.length })),
    read(name: string) {
      const document = documents.find((item) => item.name === name);
      if (document === undefined) {
        return { ok: false, name, error: `No local document is named ${name}.` };
      }
      return readStored(document);
    },
    search(name: string, query: string) {
      const document = documents.find((item) => item.name === name);
      if (document === undefined || query.trim().length === 0) {
        return [];
      }
      const needle = query.toLowerCase();
      return document.text
        .split(/\r?\n/)
        .flatMap((line, index) =>
          line.toLowerCase().includes(needle) ? [{ name, line: index + 1, text: line.trim() }] : [],
        );
    },
  };
}

export function createJsonResults(
  readText: () => string | null,
  writeText: (text: string) => void,
): ResultLibrary {
  const load = (): SavedRecord[] => decodeSavedRecords(readText());
  return {
    save(kind, operationId, body) {
      const records = load();
      if (records.some((record) => record.kind === kind && record.id === operationId)) {
        return { saved: true, duplicate: true, id: operationId };
      }
      writeText(JSON.stringify([...records, { kind, id: operationId, body }]));
      return { saved: true, duplicate: false, id: operationId };
    },
    read(kind, operationId) {
      const matches = load().filter(
        (record) =>
          record.kind === kind && (operationId === undefined || record.id === operationId),
      );
      return matches[matches.length - 1] ?? null;
    },
    list: () => load(),
  };
}

export function decodeStoredDocuments(text: string | null): StoredDocument[] {
  return decodeRecords(text).flatMap((record) => {
    if (
      typeof record.name !== "string" ||
      typeof record.text !== "string" ||
      record.text.includes("\u0000")
    ) {
      return [];
    }
    return [{ name: record.name, text: record.text }];
  });
}

function decodeSavedRecords(text: string | null): SavedRecord[] {
  return decodeRecords(text).flatMap((record) => {
    if (
      (record.kind !== "checklist" && record.kind !== "report") ||
      typeof record.id !== "string"
    ) {
      return [];
    }
    return [{ kind: record.kind, id: record.id, body: record.body }];
  });
}

function decodeRecords(text: string | null): readonly { readonly [key: string]: unknown }[] {
  if (text === null || text.trim().length === 0) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item): item is { readonly [key: string]: unknown } =>
        typeof item === "object" && item !== null && !Array.isArray(item),
    );
  } catch {
    return [];
  }
}

export function createMemoryResults(): ResultLibrary {
  const records: SavedRecord[] = [];
  return {
    save(kind, operationId, body) {
      const existing = records.find((record) => record.kind === kind && record.id === operationId);
      if (existing !== undefined) {
        return { saved: true, duplicate: true, id: operationId };
      }
      records.push({ kind, id: operationId, body });
      return { saved: true, duplicate: false, id: operationId };
    },
    read(kind, operationId) {
      const matches = records.filter(
        (record) =>
          record.kind === kind && (operationId === undefined || record.id === operationId),
      );
      return matches[matches.length - 1] ?? null;
    },
    list: () => [...records],
  };
}

export function readStored(
  document: StoredDocument,
):
  | { readonly ok: true; readonly name: string; readonly text: string }
  | { readonly ok: false; readonly name: string; readonly error: string } {
  if (document.text.includes("\u0000")) {
    return { ok: false, name: document.name, error: `${document.name} is not a text document.` };
  }
  return { ok: true, name: document.name, text: document.text };
}

export function decodeDocument(name: string, bytes: Uint8Array): StoredDocument {
  if (name.toLowerCase().endsWith(".pdf")) {
    const extracted = extractPdfText(bytes);
    if (extracted.error !== undefined) {
      return { name, text: extracted.error };
    }
    return { name, text: extracted.text };
  }
  return { name, text: decodeUtf8(bytes) ?? latin1(bytes) };
}

function latin1(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
}
