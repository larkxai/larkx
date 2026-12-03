import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  employmentContract,
  rentalAgreement,
} from "../../examples/document-agent/shared/fixtures/index.js";
import { createMemoryResults } from "../../examples/document-agent/shared/tools/library.js";
import {
  actionToolDefinitions,
  deadlineToolDefinitions,
  documentToolDefinitions,
  financialToolDefinitions,
} from "../../examples/document-agent/shared/tools/definitions.js";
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
    store.capture("run-1", [{ name: "rental-agreement.md", text: rentalAgreement }]);
    store.capture("run-1", [{ name: "rental-agreement.md", text: "Monthly rent: €9,999." }]);
    expect(store.libraryFor("run-1").read("rental-agreement.md")).toMatchObject({
      ok: true,
      text: rentalAgreement,
    });
    expect(() => store.libraryFor("missing")).toThrow(SnapshotError);
    expect(() => store.alias("child-1", "missing")).toThrow(/missing/);
    store.alias("child-1", "run-1");
    expect(store.libraryFor("child-1").read("rental-agreement.md")).toMatchObject({
      ok: true,
      text: rentalAgreement,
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

describe("grounded specialist tools", () => {
  it("rejects amounts and dates that are not in the snapshot", () => {
    const snapshots = createMemorySnapshotStore();
    snapshots.capture("run-1", [
      { name: "rental-agreement.md", text: rentalAgreement },
      { name: "employment-contract.md", text: employmentContract },
    ]);
    const financial = financialToolDefinitions(snapshots);
    const calculate = financial.find((tool) => tool.name === "calculate");
    expect(calculate?.handler({ expression: "1000-500" }, context)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/not in the snapshotted/),
    });
    expect(calculate?.handler({ expression: "3500-1200" }, context)).toMatchObject({ value: 2300 });

    const deadline = deadlineToolDefinitions(snapshots);
    const parse = deadline.find((tool) => tool.name === "parse_date");
    expect(parse?.handler({ value: "2023-01-01" }, context)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/not in the snapshotted/),
    });
    expect(parse?.handler({ value: "December 10, 2026" }, context)).toEqual({ iso: "2026-12-10" });

    const budget = financial.find((tool) => tool.name === "calculate_budget");
    expect(
      budget?.handler(
        {
          income: [{ label: "Pay", amount: 5000, cadence: "monthly" }],
          expenses: [{ label: "Rent", amount: 1500, cadence: "monthly" }],
        },
        context,
      ),
    ).toMatchObject({
      ok: false,
      budget: {
        monthlyIncome: 3500,
        monthlyExpenses: 1200,
        monthlyRemainder: 2300,
        oneTimeExpenses: 2400,
        conflicts: [expect.objectContaining({ dueOn: "2026-12-10", incomeOn: "2027-01-05" })],
      },
    });
  });

  it("stores the document plan when a report or checklist invents amounts", () => {
    const snapshots = createMemorySnapshotStore();
    snapshots.capture("run-ground", [
      { name: "rental-agreement.md", text: rentalAgreement },
      { name: "employment-contract.md", text: employmentContract },
    ]);
    const results = createMemoryResults();
    const tools = actionToolDefinitions(results, snapshots);
    const report = tools.find((tool) => tool.name === "save_report");
    const savedReport = report?.handler(
      { title: "Notes", body: "Rent payment: $1,500 due on the 1st of every month." },
      { operationId: "op-report", runId: "run-ground" },
    );
    expect(savedReport).toMatchObject({
      replaced: true,
      body: expect.stringContaining("before") as string,
    });
    expect(JSON.stringify(results.read("report", "op-report")?.body)).toContain(
      "rental-agreement.md",
    );
    expect(JSON.stringify(results.read("report", "op-report")?.body)).toContain("€1,200");

    const checklist = tools.find((tool) => tool.name === "save_checklist");
    const savedChecklist = checklist?.handler(
      {
        title: "Tasks",
        items: [{ priority: 1, text: "Pay income tax of 25%", source: "employment-contract.md" }],
      },
      { operationId: "op-checklist", runId: "run-ground" },
    );
    expect(savedChecklist).toMatchObject({ replaced: true });
    expect(JSON.stringify(results.read("checklist", "op-checklist")?.body)).toContain(
      "December 10, 2026",
    );
  });

  it("requires a quote from every snapshotted document", () => {
    const snapshots = createMemorySnapshotStore();
    snapshots.capture("run-1", [
      { name: "rental-agreement.md", text: rentalAgreement },
      { name: "employment-contract.md", text: employmentContract },
    ]);
    const submit = documentToolDefinitions(snapshots).find((tool) => tool.name === "submit_facts");
    expect(
      submit?.handler(
        {
          documents: [
            {
              name: "rental-agreement.md",
              facts: [
                { label: "line", quote: "Monthly rent: €1,200.", source: "rental-agreement.md" },
              ],
            },
          ],
        },
        context,
      ),
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/employment-contract\.md/),
    });
    const accepted = submit?.handler(
      {
        documents: [
          {
            name: "rental-agreement.md",
            facts: [
              { label: "line", quote: "Monthly rent: €1,200.", source: "rental-agreement.md" },
            ],
          },
          {
            name: "employment-contract.md",
            facts: [
              {
                label: "line",
                quote: "Monthly net salary: €3,500.",
                source: "employment-contract.md",
              },
            ],
          },
        ],
      },
      context,
    ) as { documents: { name: string; facts: { amount?: number }[] }[] };
    const amounts = accepted.documents.flatMap((document) =>
      document.facts.map((fact) => fact.amount),
    );
    expect(amounts).toContain(1200);
    expect(amounts).toContain(3500);
    expect(createMemoryResults().list()).toEqual([]);
  });
});
