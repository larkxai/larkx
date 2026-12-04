import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { meetingNotes } from "../../examples/document-agent/shared/fixtures/index.js";
import { createMemoryResults } from "../../examples/document-agent/shared/tools/library.js";
import { taskToolDefinitions } from "../../examples/document-agent/shared/tools/definitions.js";
import {
  SnapshotError,
  createCallbackSnapshotStore,
  createMemorySnapshotStore,
} from "../../examples/document-agent/shared/tools/snapshots.js";
import { writeImmutableFile } from "../../examples/document-agent/cli/storage.js";

const context = { operationId: "op-1", runId: "run-1" };

describe("document snapshot reliability", () => {
  it("keeps the first snapshot and rejects a missing or corrupt one", () => {
    const store = createMemorySnapshotStore();
    store.capture("run-1", [{ name: "meeting-notes.md", text: meetingNotes }]);
    store.capture("run-1", [{ name: "meeting-notes.md", text: "replaced" }]);
    expect(store.libraryFor("run-1").read("meeting-notes.md")).toMatchObject({
      ok: true,
      text: meetingNotes,
    });
    expect(() => store.libraryFor("missing")).toThrow(SnapshotError);
    expect(() => store.alias("child-1", "missing")).toThrow(/missing/);
    store.alias("child-1", "run-1");
    expect(store.libraryFor("child-1").read("meeting-notes.md")).toMatchObject({
      ok: true,
      text: meetingNotes,
    });
  });

  it("fails closed when a stored snapshot is corrupt", () => {
    const files = new Map<string, string>([["run-1", "{not-json"]]);
    const store = createCallbackSnapshotStore(
      (runId) => files.get(runId) ?? null,
      (runId, text) => files.set(runId, text),
    );
    expect(() => store.libraryFor("run-1")).toThrow(/corrupted/);
    expect(() => store.libraryFor("absent")).toThrow(/missing/);
  });

  it("publishes a snapshot only after the file is complete", () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-snapshot-"));
    const path = join(directory, "run-1.json");
    writeImmutableFile(path, JSON.stringify([{ name: "notes.txt", text: "Hello" }]));
    writeImmutableFile(path, JSON.stringify([{ name: "notes.txt", text: "replaced" }]));
    expect(readFileSync(path, "utf8")).toContain("Hello");
    expect(readFileSync(path, "utf8")).not.toContain("replaced");
    writeFileSync(path, "{");
    const store = createCallbackSnapshotStore(
      (runId) => (runId === "run-1" ? readFileSync(path, "utf8") : null),
      () => undefined,
    );
    expect(() => store.libraryFor("run-1")).toThrow(/corrupted/);
  });
});

describe("checklist validation", () => {
  it("rejects an item that is not in the snapshot and keeps a copied line", () => {
    const snapshots = createMemorySnapshotStore();
    snapshots.capture("run-1", [{ name: "meeting-notes.md", text: meetingNotes }]);
    const results = createMemoryResults();
    const save = taskToolDefinitions(results, snapshots).find(
      (tool) => tool.name === "save_checklist",
    );
    expect(
      save?.handler(
        {
          title: "Checklist",
          items: [{ text: "Invent a launch budget of $1,500." }],
        },
        context,
      ),
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/not in the attached documents/) as string,
    });
    expect(results.list()).toHaveLength(0);
    const saved = save?.handler(
      {
        title: "Checklist",
        items: [{ text: "Alex should update the landing page by December 7." }],
      },
      context,
    );
    expect(saved).toMatchObject({ saved: true, duplicate: false });
    expect(results.list()).toHaveLength(1);
    expect(
      save?.handler(
        {
          title: "Checklist",
          items: [{ text: "Alex should update the landing page by December 7." }],
        },
        context,
      ),
    ).toMatchObject({ duplicate: true });
    expect(
      save?.handler(
        {
          title: "Checklist",
          items: [{ text: "Alex should update the landing page by December 7." }],
        },
        { operationId: "op-2", runId: "run-1" },
      ),
    ).toMatchObject({ duplicate: true });
    expect(results.list()).toHaveLength(1);
  });
});
