import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  budgetInputFromFacts,
  buildPlan,
  computeBudget,
  evaluateExpression,
  extractFacts,
  obligationConflicts,
} from "../../examples/document-agent/shared/tools/analyze.js";
import { createJsonResults } from "../../examples/document-agent/shared/tools/library.js";
import { extractPdfText } from "../../examples/document-agent/shared/tools/pdf.js";
import {
  employmentContract,
  rentalAgreement,
  travelItinerary,
} from "../../examples/document-agent/shared/fixtures/index.js";
import { selectSpecialists } from "../../examples/document-agent/shared/agents/names.js";

describe("document analysis", () => {
  it("derives the flagship obligations from the document text", () => {
    const facts = [
      ...extractFacts("rental-agreement.md", rentalAgreement),
      ...extractFacts("employment-contract.md", employmentContract),
    ];
    const budget = computeBudget(budgetInputFromFacts(facts));
    expect(budget.monthlyIncome).toBe(3500);
    expect(budget.monthlyExpenses).toBe(1200);
    expect(budget.monthlyRemainder).toBe(2300);
    expect(budget.oneTimeExpenses).toBe(2400);
    expect(budget.annualRent).toBe(14400);
    const conflicts = obligationConflicts(facts).map((item) => item.label);
    expect(conflicts).toContain("Deposit deadline");
    expect(conflicts).toContain("Move-in date");
    expect(conflicts).not.toContain("First salary payment");
    const plan = buildPlan(facts);
    expect(plan.report).toContain("€1,200");
    expect(plan.report).toContain("€2,400");
    expect(plan.report).toContain("January 5, 2027");
    expect(plan.report).toContain("before");
    expect(plan.items.some((item) => item.priority === 1 && item.text.includes("€2,400"))).toBe(
      true,
    );
  });

  it("changes the plan when the document amount changes", () => {
    const facts = extractFacts("rental-agreement.md", rentalAgreement.replace("€1,200", "€1,300"));
    expect(computeBudget(budgetInputFromFacts(facts)).monthlyExpenses).toBe(1300);
  });

  it("does not treat the later hotel date as a salary conflict", () => {
    const facts = [
      ...extractFacts("employment-contract.md", employmentContract),
      ...extractFacts("travel-itinerary.md", travelItinerary),
    ];
    expect(obligationConflicts(facts).some((item) => item.label.includes("hotel"))).toBe(false);
  });

  it("rejects malformed arithmetic and unreadable dates", () => {
    expect(() => evaluateExpression("3500-1200")).not.toThrow();
    expect(evaluateExpression("3500-1200")).toBe(2300);
    expect(() => evaluateExpression("process.exit()")).toThrow(/not arithmetic/);
    expect(extractFacts("empty.md", "Hello\nNo figures here.")).toEqual([]);
  });

  it("extracts literal PDF text and reports a compressed PDF", () => {
    const pdf = `%PDF-1.1
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
4 0 obj << /Length 44 >> stream
BT (Monthly rent: €1,200) Tj ET
endstream
endobj
%%EOF`;
    expect(extractPdfText(new TextEncoder().encode(pdf)).text).toContain("Monthly rent: €1,200");
    const compressed = pdf.replace("stream", "stream\n/FlateDecode");
    expect(extractPdfText(new TextEncoder().encode("%PDF-1.4\n/FlateDecode\n")).error).toMatch(
      /compressed/,
    );
    expect(compressed).toContain("FlateDecode");
  });

  it("keeps the Markdown fixtures identical to the bundled text", () => {
    const root = fileURLToPath(
      new URL("../../examples/document-agent/shared/fixtures/", import.meta.url),
    );
    expect(readFileSync(`${root}rental-agreement.md`, "utf8")).toBe(rentalAgreement);
    expect(readFileSync(`${root}employment-contract.md`, "utf8")).toBe(employmentContract);
    expect(readFileSync(`${root}travel-itinerary.md`, "utf8")).toBe(travelItinerary);
  });

  it("selects specialists from the request", () => {
    const flagship =
      "Analyze these documents. Identify my financial obligations, important deadlines and potential conflicts. Create and save a prioritized action plan.";
    expect(selectSpecialists(flagship)).toEqual([
      "document-agent",
      "financial-agent",
      "deadline-agent",
      "action-plan-agent",
    ]);
    expect(
      selectSpecialists("What is the monthly rent?\n\nAttached documents:\n- rental-agreement.md"),
    ).toEqual(["document-agent", "financial-agent"]);
    expect(
      selectSpecialists("When is the move-in date?\n\nAttached documents:\n- rental-agreement.md"),
    ).toEqual(["document-agent", "deadline-agent"]);
    expect(selectSpecialists("hello")).toEqual([]);
  });

  it("keeps one checklist when the same operation is saved again", () => {
    let stored: string | null = null;
    const results = createJsonResults(
      () => stored,
      (text) => {
        stored = text;
      },
    );
    expect(results.save("checklist", "operation-1", { title: "first" }).duplicate).toBe(false);
    expect(results.save("checklist", "operation-1", { title: "second" }).duplicate).toBe(true);
    expect(results.list()).toEqual([
      { kind: "checklist", id: "operation-1", body: { title: "first" } },
    ]);
  });
});
