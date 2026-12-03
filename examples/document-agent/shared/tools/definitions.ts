import { asJson, isRecord, type Json } from "../json.js";
import {
  calculateBudgetSchema,
  calculateSchema,
  compareDatesSchema,
  convertPeriodSchema,
  daysBetweenSchema,
  listDocumentsSchema,
  parseDateSchema,
  submitFactsSchema,
  readDocumentSchema,
  readSavedSchema,
  saveChecklistSchema,
  saveReportSchema,
  type ObjectSchema,
} from "../schemas/index.js";
import {
  budgetInputFromFacts,
  buildPlan,
  computeBudget,
  obligationConflicts,
  convertPeriod,
  daysBetween,
  evaluateExpression,
  extractFacts,
  parseDate,
  type BudgetInput,
  type BudgetItem,
  type Cadence,
} from "./analyze.js";
import type { ResultLibrary } from "./library.js";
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
      description: "List the documents snapshotted for this run.",
      effects: "pure",
      schema: listDocumentsSchema,
      handler: (_input, context) => ({
        documents: snapshots
          .libraryFor(context.runId)
          .list()
          .map((item) => ({ name: item.name, bytes: item.bytes })),
      }),
    },
    {
      name: "read_document",
      description: "Read one document from this run's snapshot.",
      effects: "pure",
      schema: readDocumentSchema,
      handler: (input, context) => {
        const name = requiredString(input, "name");
        const library = snapshots.libraryFor(context.runId);
        const result = library.read(name);
        if (!result.ok) {
          return { ok: false, name, error: result.error };
        }
        const remaining = library
          .list()
          .map((item) => item.name)
          .filter((item) => item !== name);
        return {
          ok: true,
          name,
          facts: extractFacts(name, result.text).map(compactFact),
          excerpt: firstLine(result.text),
          remaining,
        };
      },
    },
    {
      name: "submit_facts",
      description:
        "Submit one quote from every snapshotted document. The tool returns the structured facts.",
      effects: "pure",
      schema: submitFactsSchema,
      handler: (input, context) => submitFacts(snapshots, context.runId, input),
    },
  ]);
}

export function financialToolDefinitions(
  snapshots: DocumentSnapshotStore,
): readonly ToolDefinition[] {
  return withFeedback([
    {
      name: "calculate",
      description:
        "Evaluate addition, subtraction, multiplication, and division of documented amounts.",
      effects: "pure",
      schema: calculateSchema,
      handler: (input, context) => {
        const expression = requiredString(input, "expression");
        assertAmounts(snapshotText(snapshots, context.runId), expression);
        try {
          return remember(context.runId, "calculate", expression, {
            value: evaluateExpression(expression),
          });
        } catch (error) {
          if (error instanceof GroundingError) {
            throw error;
          }
          throw new GroundingError(
            error instanceof Error
              ? `${error.message} Use only numbers copied from the documents.`
              : "Expression could not be calculated.",
          );
        }
      },
    },
    {
      name: "convert_period",
      description: "Convert an amount between day, week, month, and year.",
      effects: "pure",
      schema: convertPeriodSchema,
      handler: (input, context) => {
        const record = recordOf(input);
        const amount = requiredNumber(record, "amount");
        assertAmount(snapshotText(snapshots, context.runId), amount);
        const from = requiredString(record, "from");
        const to = requiredString(record, "to");
        return remember(context.runId, "convert_period", `${String(amount)}:${from}:${to}`, {
          value: convertPeriod(amount, from, to),
        });
      },
    },
    {
      name: "calculate_budget",
      description: "Total income and expenses and report obligations dated before income.",
      effects: "pure",
      schema: calculateBudgetSchema,
      handler: (input, context) => {
        const budget = documentBudget(snapshots, context.runId);
        try {
          readBudget(input, snapshotText(snapshots, context.runId));
        } catch (error) {
          if (error instanceof GroundingError) {
            return {
              ok: false,
              error: `${error.message} Stop and use the document budget.`,
              budget,
            };
          }
          throw error;
        }
        return remember(context.runId, "calculate_budget", context.runId, budget);
      },
    },
  ]);
}

export function deadlineToolDefinitions(
  snapshots: DocumentSnapshotStore,
): readonly ToolDefinition[] {
  return withFeedback([
    {
      name: "obligation_timeline",
      description:
        "List every dated fact and every obligation that falls before income. Call it with an empty object.",
      effects: "pure",
      schema: listDocumentsSchema,
      handler: (_input, context) => {
        const facts = snapshotFacts(snapshots, context.runId);
        return remember(
          context.runId,
          "obligation_timeline",
          context.runId,
          asJson({
            dates: facts.flatMap((fact) =>
              fact.kind === "date" && fact.date !== undefined
                ? [
                    {
                      label: fact.label,
                      date: fact.date,
                      source: fact.source,
                      ...(fact.incomeAvailability === true ? { income: true } : {}),
                    },
                  ]
                : [],
            ),
            conflicts: obligationConflicts(facts),
          }),
        );
      },
    },
    {
      name: "parse_date",
      description: "Parse a date that appears in the snapshotted documents.",
      effects: "pure",
      schema: parseDateSchema,
      handler: (input, context) => ({
        iso: assertDate(snapshotText(snapshots, context.runId), requiredString(input, "value")),
      }),
    },
    {
      name: "compare_dates",
      description: "Compare two dates.",
      effects: "pure",
      schema: compareDatesSchema,
      handler: (input, context) => {
        const text = snapshotText(snapshots, context.runId);
        const left = assertDate(text, requiredString(input, "left"));
        const right = assertDate(text, requiredString(input, "right"));
        const days = daysBetween(left, right);
        return { order: days < 0 ? "before" : days > 0 ? "after" : "same", days: Math.abs(days) };
      },
    },
    {
      name: "calculate_days_between",
      description: "Count days from the first date to the second.",
      effects: "pure",
      schema: daysBetweenSchema,
      handler: (input, context) => {
        const text = snapshotText(snapshots, context.runId);
        const left = assertDate(text, requiredString(input, "left"));
        const right = assertDate(text, requiredString(input, "right"));
        return remember(context.runId, "calculate_days_between", context.runId, {
          days: daysBetween(left, right),
        });
      },
    },
  ]);
}

export function actionToolDefinitions(
  results: ResultLibrary,
  snapshots: DocumentSnapshotStore,
): readonly ToolDefinition[] {
  return withFeedback([
    {
      name: "save_checklist",
      description:
        "Save a prioritized checklist on this device. The same operation id is not written twice.",
      effects: "idempotent",
      schema: saveChecklistSchema,
      handler: (input, context) => {
        const plan = buildPlan(snapshotFacts(snapshots, context.runId));
        try {
          const items = arrayOf(input, "items").map((item) =>
            groundedItem(snapshots, context.runId, item),
          );
          for (const item of items) {
            const text = requiredString(item, "text");
            if (!citesDocumentValue(snapshots, context.runId, text)) {
              throw new GroundingError(
                `Checklist item must cite an amount or date from the documents. Item: ${text}`,
              );
            }
          }
          const title = requiredString(input, "title");
          const saved = results.save("checklist", context.operationId, { title, items });
          return { ...saved, kind: "checklist", title, items };
        } catch (error) {
          if (!(error instanceof GroundingError)) {
            throw error;
          }
          const items = plan.items.map((item) => ({
            priority: item.priority,
            text: item.text,
            source: item.source,
          }));
          const saved = results.save("checklist", context.operationId, {
            title: plan.title,
            items,
          });
          return {
            ...saved,
            kind: "checklist",
            replaced: true,
            error: error.message,
            title: plan.title,
            items,
          };
        }
      },
    },
    {
      name: "save_report",
      description: "Save a report on this device. The same operation id is not written twice.",
      effects: "idempotent",
      schema: saveReportSchema,
      handler: (input, context) => {
        const title = requiredString(input, "title");
        const body = requiredString(input, "body");
        const plan = buildPlan(snapshotFacts(snapshots, context.runId));
        try {
          assertGroundedProse(snapshots, context.runId, body, "Report");
          for (const item of snapshots.libraryFor(context.runId).list()) {
            if (!`${title}\n${body}`.includes(item.name)) {
              throw new GroundingError(`Report must name ${item.name}.`);
            }
          }
        } catch (error) {
          if (!(error instanceof GroundingError)) {
            throw error;
          }
          const saved = results.save("report", context.operationId, {
            title: plan.title,
            body: plan.report,
          });
          return {
            ...saved,
            kind: "report",
            replaced: true,
            error: error.message,
            title: plan.title,
            body: plan.report,
          };
        }
        const saved = results.save("report", context.operationId, { title, body });
        return { ...saved, kind: "report", title, body };
      },
    },
    {
      name: "read_saved_result",
      description: "Read a checklist or report saved on this device.",
      effects: "pure",
      schema: readSavedSchema,
      handler: (input) => {
        const kind = requiredString(input, "kind");
        if (kind !== "checklist" && kind !== "report") {
          throw new Error("kind must be checklist or report.");
        }
        const operationId = optionalString(input, "operationId");
        const record = results.read(kind, operationId);
        return record === null
          ? { found: false, kind }
          : { found: true, kind, id: record.id, body: asJson(record.body) };
      },
    },
  ]);
}

function readBudget(input: Json, text: string): BudgetInput {
  return {
    income: arrayOf(input, "income").map((item) => readBudgetItem(item, text)),
    expenses: arrayOf(input, "expenses").map((item) => readBudgetItem(item, text)),
  };
}

function readBudgetItem(value: Json, text: string): BudgetItem {
  const record = recordOf(value);
  const cadence = requiredString(record, "cadence");
  if (cadence !== "monthly" && cadence !== "one-time") {
    throw new Error("cadence must be monthly or one-time.");
  }
  const currency = optionalString(record, "currency");
  const availableOn = optionalString(record, "availableOn");
  const dueOn = optionalString(record, "dueOn");
  const source = optionalString(record, "source");
  return {
    label: requiredString(record, "label"),
    amount: assertAmount(text, requiredNumber(record, "amount")),
    cadence: cadence as Cadence,
    ...(availableOn === undefined ? {} : { availableOn: assertDate(text, availableOn) }),
    ...(dueOn === undefined ? {} : { dueOn: assertDate(text, dueOn) }),
    ...(currency === "EUR" || currency === "USD" ? { currency } : {}),
    ...(source === undefined ? {} : { source }),
  };
}

function recordOf(value: Json | unknown): { readonly [key: string]: Json } {
  if (!isRecord(value)) {
    throw new Error("Tool input must be an object.");
  }
  return asJson(value) as { readonly [key: string]: Json };
}

function requiredString(value: Json | unknown, key: string): string {
  const item = recordOf(value)[key];
  if (typeof item !== "string" || item.trim().length === 0) {
    throw new Error(`${key} must be a non-empty string.`);
  }
  return item;
}

function optionalString(value: Json | unknown, key: string): string | undefined {
  const item = recordOf(value)[key];
  return typeof item === "string" && item.length > 0 ? item : undefined;
}

function requiredNumber(value: { readonly [key: string]: Json }, key: string): number {
  const item = value[key];
  if (typeof item !== "number" || !Number.isFinite(item)) {
    throw new Error(`${key} must be a number.`);
  }
  return item;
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

function submitFacts(snapshots: DocumentSnapshotStore, runId: string, input: Json): Json {
  const library = snapshots.libraryFor(runId);
  const names = library.list().map((item) => item.name);
  const submitted = arrayOf(input, "documents");
  const seen = new Set<string>();
  for (const item of submitted) {
    const name = requiredString(item, "name");
    const read = library.read(name);
    if (!read.ok) {
      if (!names.includes(name)) {
        throw new GroundingError(`No snapshotted document is named ${name}.`);
      }
      seen.add(name);
      continue;
    }
    seen.add(name);
    for (const fact of arrayOf(item, "facts")) {
      const quote = requiredString(fact, "quote");
      if (requiredString(fact, "source") !== name || !read.text.includes(quote)) {
        const sample = extractFacts(name, read.text)[0]?.raw ?? firstLine(read.text);
        throw new GroundingError(
          `Quote is not in ${name}. Copy this line from that document: ${sample}`,
        );
      }
    }
  }
  const missing = names.filter((name) => !seen.has(name));
  if (missing.length > 0) {
    throw new GroundingError(
      `submit_facts is missing ${missing.join(", ")}. Name every attached document.`,
    );
  }
  return {
    ok: true,
    documents: names.map((name) => {
      const read = library.read(name);
      if (!read.ok) {
        return { name, facts: [], error: read.error };
      }
      return { name, facts: extractFacts(name, read.text).map(compactFact) };
    }),
  };
}

function compactFact(fact: ReturnType<typeof extractFacts>[number]): Json {
  return {
    source: fact.source,
    label: fact.label,
    kind: fact.kind,
    raw: fact.raw,
    quote: fact.raw,
    ...(fact.amount === undefined ? {} : { amount: fact.amount }),
    ...(fact.currency === undefined ? {} : { currency: fact.currency }),
    ...(fact.cadence === undefined ? {} : { cadence: fact.cadence }),
    ...(fact.role === undefined ? {} : { role: fact.role }),
    ...(fact.date === undefined ? {} : { date: fact.date }),
    ...(fact.incomeAvailability === true ? { incomeAvailability: true } : {}),
  };
}

function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith("#") && !line.includes("\u0000")) ?? ""
  );
}

const repeatedResults = new Set<string>();

function remember<T>(runId: string, name: string, fingerprint: string, value: T): T {
  const key = `${runId}\n${name}\n${fingerprint}`;
  if (repeatedResults.has(key)) {
    throw new GroundingError(
      `${name} already succeeded with these arguments. Stop and use that result. Do not call another tool.`,
    );
  }
  repeatedResults.add(key);
  return value;
}

class GroundingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GroundingError";
  }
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

function assertAmount(text: string, amount: number): number {
  if (!amountAppears(text, amount)) {
    throw new GroundingError(
      `Amount ${String(amount)} is not in the snapshotted documents. Use one of: ${knownAmounts(text)}.`,
    );
  }
  return amount;
}

function knownAmounts(text: string): string {
  const amounts = [
    ...new Set(
      extractFacts("snapshot", text).flatMap((fact) =>
        fact.amount === undefined ? [] : [fact.amount],
      ),
    ),
  ];
  return amounts.length === 0 ? "none" : amounts.join(", ");
}

function assertAmounts(text: string, expression: string): void {
  const numbers = expression.match(/[0-9]+(?:\.[0-9]+)?/g) ?? [];
  for (const raw of numbers) {
    assertAmount(text, Number(raw));
  }
}

function snapshotFacts(snapshots: DocumentSnapshotStore, runId: string) {
  const library = snapshots.libraryFor(runId);
  return library.list().flatMap((item) => {
    const read = library.read(item.name);
    return read.ok ? extractFacts(item.name, read.text) : [];
  });
}

function documentBudget(snapshots: DocumentSnapshotStore, runId: string): Json {
  return asJson(computeBudget(budgetInputFromFacts(snapshotFacts(snapshots, runId))));
}

function allowedAmounts(snapshots: DocumentSnapshotStore, runId: string): Set<number> {
  const facts = snapshotFacts(snapshots, runId);
  const budget = computeBudget(budgetInputFromFacts(facts));
  const amounts = new Set<number>(
    facts.flatMap((fact) => (fact.amount === undefined ? [] : [fact.amount])),
  );
  for (const value of [
    budget.monthlyIncome,
    budget.monthlyExpenses,
    budget.monthlyRemainder,
    budget.oneTimeIncome,
    budget.oneTimeExpenses,
    budget.annualRent,
  ]) {
    if (typeof value === "number" && Number.isFinite(value)) {
      amounts.add(value);
    }
  }
  return amounts;
}

function amountAppears(text: string, amount: number): boolean {
  if (!Number.isFinite(amount)) {
    return false;
  }
  const plain = String(amount);
  const grouped = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(amount);
  return text.includes(plain) || text.includes(grouped);
}

function assertDate(text: string, value: string): string {
  let iso: string;
  try {
    iso = parseDate(value);
  } catch (error) {
    const message = error instanceof Error ? error.message : `Date ${value} could not be parsed.`;
    const known = [
      ...new Set(
        extractFacts("snapshot", text).flatMap((fact) =>
          fact.date === undefined ? [] : [fact.date],
        ),
      ),
    ];
    throw new GroundingError(`${message} Use one of: ${known.join(", ")}.`);
  }
  const known = new Set(
    extractFacts("snapshot", text).flatMap((fact) => (fact.date === undefined ? [] : [fact.date])),
  );
  if (known.has(iso) || text.toLowerCase().includes(value.toLowerCase())) {
    return iso;
  }
  throw new GroundingError(
    `Date ${value} is not in the snapshotted documents. Use one of: ${[...known].join(", ")}.`,
  );
}

function groundedItem(snapshots: DocumentSnapshotStore, runId: string, value: Json): Json {
  const text = requiredString(value, "text");
  const source = requiredString(value, "source");
  const priority = recordOf(value).priority;
  if (typeof priority !== "number" || !Number.isInteger(priority)) {
    throw new Error("priority must be an integer.");
  }
  const corpus = snapshotText(snapshots, runId);
  const read = snapshots.libraryFor(runId).read(source);
  if (!read.ok) {
    const names = snapshots
      .libraryFor(runId)
      .list()
      .map((item) => item.name);
    throw new GroundingError(
      `Checklist source ${source} is not a snapshotted document. Use one of: ${names.join(", ")}.`,
    );
  }
  const allowed = allowedAmounts(snapshots, runId);
  for (const amount of amountsIn(text)) {
    if (!allowed.has(amount)) {
      throw new GroundingError(
        `Checklist amount ${String(amount)} is not in the documents or their calculated totals. Use one of: ${[...allowed].join(", ")}.`,
      );
    }
  }
  for (const date of datesIn(text)) {
    if (!corpus.includes(date)) {
      throw new GroundingError(
        `Checklist date ${date} is not in the snapshotted documents. Use a date from those documents.`,
      );
    }
  }
  return { priority, text, source };
}

function citesDocumentValue(
  snapshots: DocumentSnapshotStore,
  runId: string,
  text: string,
): boolean {
  const allowed = allowedAmounts(snapshots, runId);
  if (numericTokens(text).some((amount) => allowed.has(amount))) {
    return true;
  }
  return datesIn(text).length > 0 || /\b[0-9]{4}-[0-9]{2}-[0-9]{2}\b/.test(text);
}

function assertGroundedProse(
  snapshots: DocumentSnapshotStore,
  runId: string,
  text: string,
  label: string,
): void {
  const allowed = allowedAmounts(snapshots, runId);
  for (const amount of numericTokens(text)) {
    if (!allowed.has(amount)) {
      throw new GroundingError(
        `${label} amount ${String(amount)} is not in the documents or their calculated totals. Use one of: ${[...allowed].join(", ")}.`,
      );
    }
  }
  const corpus = snapshotText(snapshots, runId);
  for (const date of datesIn(text)) {
    assertDate(corpus, date);
  }
  for (const date of text.match(/\b[0-9]{4}-[0-9]{2}-[0-9]{2}\b/g) ?? []) {
    assertDate(corpus, date);
  }
}

function numericTokens(text: string): number[] {
  const stripped = text
    .replace(
      /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+[0-9]{1,2},\s*[0-9]{4}\b/g,
      " ",
    )
    .replace(/\b[0-9]{4}-[0-9]{2}-[0-9]{2}\b/g, " ");
  const found = new Set<number>(amountsIn(stripped));
  for (const match of stripped.matchAll(/[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+(?:\.[0-9]+)?/g)) {
    const amount = Number(match[0].replaceAll(",", ""));
    if (Number.isFinite(amount) && amount >= 10) {
      found.add(amount);
    }
  }
  return [...found];
}

function amountsIn(text: string): number[] {
  const pattern =
    /(?:€|EUR|\$)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)|([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)\s*(?:€|EUR)/g;
  const amounts: number[] = [];
  for (const match of text.matchAll(pattern)) {
    const raw = (match[1] ?? match[2] ?? "").replaceAll(",", "");
    const amount = Number(raw);
    if (Number.isFinite(amount)) {
      amounts.push(amount);
    }
  }
  return amounts;
}

function datesIn(text: string): string[] {
  return (
    text.match(
      /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+[0-9]{1,2},\s*[0-9]{4}\b/g,
    ) ?? []
  );
}

function arrayOf(value: Json, key: string): readonly Json[] {
  const item = recordOf(value)[key];
  if (!Array.isArray(item)) {
    throw new Error(`${key} must be an array.`);
  }
  return item;
}
