import type { Json } from "../json.js";
import { budgetInputFromFacts, buildPlan, factsFromTask, type Fact } from "../tools/analyze.js";
import {
  ACTION_AGENT,
  DEADLINE_AGENT,
  DOCUMENT_AGENT,
  FINANCIAL_AGENT,
  selectSpecialists,
} from "./names.js";

export interface ModelCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: { readonly [key: string]: Json };
}

export interface ModelReply {
  readonly message: string | null;
  readonly finish: "stop" | "tool_calls";
  readonly calls: readonly ModelCall[];
}

export interface ScriptedObservation {
  readonly agentId: string;
  readonly toolNames: readonly string[];
}

export interface ScriptedDocumentModel {
  readonly id: "scripted";
  readonly model: "scripted-document-assistant";
  readonly capabilities: { readonly toolCalling: true };
  readonly observations: ScriptedObservation[];
  complete(request: {
    readonly messages: readonly unknown[];
    readonly tools: readonly unknown[];
  }): Promise<ModelReply>;
}

interface ToolTrace {
  readonly name: string;
  readonly body: unknown;
  readonly error: boolean;
}

export function createScriptedDocumentModel(): ScriptedDocumentModel {
  const observations: ScriptedObservation[] = [];
  return {
    id: "scripted",
    model: "scripted-document-assistant",
    capabilities: { toolCalling: true },
    observations,
    async complete(request) {
      const system = messageText(request.messages, "system");
      const agentId = system.match(/Agent id: ([a-z0-9-]+)/)?.[1] ?? "";
      const toolNames = toolNamesOf(request.tools);
      observations.push({ agentId, toolNames });
      const user = messageText(request.messages, "user");
      const tools = toolTrace(request.messages);
      if (tools.some((tool) => tool.error)) {
        return stop(`A tool failed: ${tools.find((tool) => tool.error)?.body ?? "unknown error"}`);
      }
      if (agentId === DOCUMENT_AGENT) {
        return documentTurn(user, tools);
      }
      if (agentId === FINANCIAL_AGENT) {
        return financialTurn(user, tools);
      }
      if (agentId === DEADLINE_AGENT) {
        return deadlineTurn(user, tools);
      }
      if (agentId === ACTION_AGENT) {
        return actionTurn(user, tools);
      }
      if (agentId === "orchestrator") {
        return orchestratorTurn(user, tools);
      }
      throw new Error(
        `Scripted document model has no policy for "${agentId || "an unknown agent"}".`,
      );
    },
  };
}

function documentTurn(user: string, tools: readonly ToolTrace[]): ModelReply {
  const listed = tools.find((tool) => tool.name === "list_documents");
  if (listed === undefined) {
    return call("list_documents", {});
  }
  const names = documentNames(listed.body);
  const read = new Set(
    tools.filter((tool) => tool.name === "read_document").map((tool) => readName(tool.body)),
  );
  const pending = names.find((name) => !read.has(name));
  if (pending !== undefined) {
    return call("read_document", { name: pending });
  }
  if (!tools.some((tool) => tool.name === "submit_facts")) {
    return call("submit_facts", {
      documents: names.map((name) => ({
        name,
        facts: [...quoteFor(name, tools)],
      })),
    });
  }
  const submitted = tools.find((tool) => tool.name === "submit_facts");
  return stop(JSON.stringify(submitted?.body ?? { documents: [] }));
}

function quoteFor(name: string, tools: readonly ToolTrace[]): readonly Json[] {
  const result = tools.find(
    (tool) => tool.name === "read_document" && readName(tool.body) === name,
  );
  const body = record(result?.body);
  const facts = Array.isArray(body.facts) ? body.facts : [];
  const quote = facts
    .map((item) => {
      const fact = record(item);
      if (typeof fact.quote === "string" && fact.quote.length > 0) {
        return fact.quote;
      }
      return typeof fact.raw === "string" ? fact.raw : "";
    })
    .find((item) => item.length > 0);
  const excerpt = typeof body.excerpt === "string" ? body.excerpt : "";
  const line = quote ?? excerpt;
  return line.length === 0 ? [] : [{ label: "line", quote: line, source: name }];
}

function financialTurn(user: string, tools: readonly ToolTrace[]): ModelReply {
  const facts = factsFromTask(user);
  const input = budgetInputFromFacts(facts);
  if (
    !tools.some((tool) => tool.name === "calculate") &&
    input.income.some((item) => item.amount > 0)
  ) {
    const income = input.income
      .filter((item) => item.cadence === "monthly")
      .reduce((sum, item) => sum + item.amount, 0);
    const expenses = input.expenses
      .filter((item) => item.cadence === "monthly")
      .reduce((sum, item) => sum + item.amount, 0);
    return call("calculate", { expression: `${String(income)}-${String(expenses)}` });
  }
  const rent = input.expenses.find(
    (item) => item.cadence === "monthly" && /rent/i.test(item.label),
  );
  if (rent !== undefined && !tools.some((tool) => tool.name === "convert_period")) {
    return call("convert_period", { amount: rent.amount, from: "month", to: "year" });
  }
  if (!tools.some((tool) => tool.name === "calculate_budget")) {
    return call("calculate_budget", {
      income: input.income.map(budgetArgument),
      expenses: input.expenses.map(budgetArgument),
    });
  }
  const budget = tools.find((tool) => tool.name === "calculate_budget");
  return stop(JSON.stringify(budget?.body ?? { income: [], expenses: [] }));
}

function deadlineTurn(user: string, tools: readonly ToolTrace[]): ModelReply {
  const facts = factsFromTask(user).filter((fact) => fact.date !== undefined);
  const dates = [
    ...new Set(facts.map((fact) => fact.date).filter((date): date is string => date !== undefined)),
  ];
  const parsed = new Set(
    tools
      .filter((tool) => tool.name === "parse_date")
      .map((tool) => stringField(record(tool.body), "iso"))
      .filter((iso) => iso.length > 0),
  );
  const pending = dates.find((date) => !parsed.has(date));
  if (pending !== undefined) {
    return call("parse_date", { value: pending });
  }
  const income = facts.find((fact) => fact.incomeAvailability === true && fact.date !== undefined);
  const obligation = facts.find(
    (fact) =>
      fact.incomeAvailability !== true &&
      fact.date !== undefined &&
      income?.date !== undefined &&
      fact.date < income.date,
  );
  if (
    income?.date !== undefined &&
    obligation?.date !== undefined &&
    !tools.some((tool) => tool.name === "compare_dates")
  ) {
    return call("compare_dates", { left: obligation.date, right: income.date });
  }
  if (
    income?.date !== undefined &&
    obligation?.date !== undefined &&
    !tools.some((tool) => tool.name === "calculate_days_between")
  ) {
    return call("calculate_days_between", { left: obligation.date, right: income.date });
  }
  const lines = [...facts]
    .sort((left, right) => (left.date ?? "").localeCompare(right.date ?? ""))
    .map((fact) => `${fact.date ?? ""} ${fact.label}`);
  return stop(lines.join("\n"));
}

function actionTurn(user: string, tools: readonly ToolTrace[]): ModelReply {
  const plan = buildPlan(factsFromTask(user));
  if (!tools.some((tool) => tool.name === "save_report")) {
    return call("save_report", { title: plan.title, body: plan.report });
  }
  if (!tools.some((tool) => tool.name === "save_checklist")) {
    return call("save_checklist", {
      title: plan.title,
      items: plan.items.map((item) => ({
        priority: item.priority,
        text: item.text,
        source: item.source,
      })),
    });
  }
  if (!tools.some((tool) => tool.name === "read_saved_result")) {
    return call("read_saved_result", { kind: "checklist" });
  }
  return stop(plan.report);
}

function orchestratorTurn(user: string, tools: readonly ToolTrace[]): ModelReply {
  const selected = selectSpecialists(user);
  const done = new Set(tools.map((tool) => tool.name));
  const next = selected.find((name) => !done.has(name));
  if (next === undefined) {
    const action = tools.find((tool) => tool.name === ACTION_AGENT);
    const actionText = action === undefined ? "" : delegatedText(action.body);
    if (actionText.includes("Prioritized checklist")) {
      return stop(actionText);
    }
    const combined = tools
      .map((tool) => `## ${tool.name}\n${delegatedText(tool.body)}`)
      .join("\n\n");
    return stop(
      combined.length === 0
        ? "Tell me what you want extracted from the attached documents."
        : combined,
    );
  }
  const context = tools
    .map((tool) => `## ${tool.name}\n${delegatedText(tool.body)}`)
    .join("\n\n")
    .slice(0, 7000);
  return call(next, {
    task: taskFor(next),
    ...(context.length === 0 ? {} : { context }),
  });
}

function taskFor(agent: string): string {
  if (agent === DOCUMENT_AGENT) {
    return "Read every attached document and search for deadline. Extract amounts and dates. Do not invent figures.";
  }
  if (agent === FINANCIAL_AGENT) {
    return "Calculate the financial obligations from these findings. Use only figures present in the findings.";
  }
  if (agent === DEADLINE_AGENT) {
    return "Build a timeline and compare obligation dates with the first income date.";
  }
  return "Create and save a prioritized action plan from these findings.";
}

function call(name: string, args: { readonly [key: string]: Json }): ModelReply {
  return {
    message: null,
    finish: "tool_calls",
    calls: [{ id: `${name}-call`, name, arguments: args }],
  };
}

function stop(message: string): ModelReply {
  return { message, finish: "stop", calls: [] };
}

function messageText(messages: readonly unknown[], role: string): string {
  for (const message of messages) {
    if (!isRecord(message) || message.role !== role || typeof message.content !== "string") {
      continue;
    }
    return message.content;
  }
  return "";
}

function toolTrace(messages: readonly unknown[]): ToolTrace[] {
  const traces: ToolTrace[] = [];
  for (const message of messages) {
    if (!isRecord(message) || message.role !== "tool" || typeof message.content !== "string") {
      continue;
    }
    const name = typeof message.name === "string" ? message.name : "";
    const content = message.content;
    const error = content.startsWith("Tool error:") || content.startsWith("Delegated agent error:");
    const jsonStart = content.indexOf("{");
    const jsonEnd = content.lastIndexOf("}");
    let body: unknown = content;
    if (jsonStart >= 0 && jsonEnd > jsonStart) {
      try {
        body = JSON.parse(content.slice(jsonStart, jsonEnd + 1)) as unknown;
      } catch {
        body = content;
      }
    }
    traces.push({ name, body, error });
  }
  return traces;
}

function toolNamesOf(tools: readonly unknown[]): string[] {
  return tools.flatMap((tool) =>
    isRecord(tool) && typeof tool.name === "string" ? [tool.name] : [],
  );
}

function documentNames(body: unknown): string[] {
  const documents = record(body).documents;
  if (!Array.isArray(documents)) {
    return [];
  }
  return documents.flatMap((item) =>
    isRecord(item) && typeof item.name === "string" ? [item.name] : [],
  );
}

function readName(body: unknown): string {
  return stringField(record(body), "name");
}

function budgetArgument(item: {
  readonly label: string;
  readonly amount: number;
  readonly cadence: string;
  readonly availableOn?: string;
  readonly dueOn?: string;
  readonly currency?: string;
  readonly source?: string;
}): Json {
  return {
    label: item.label,
    amount: item.amount,
    cadence: item.cadence,
    ...(item.availableOn === undefined ? {} : { availableOn: item.availableOn }),
    ...(item.dueOn === undefined ? {} : { dueOn: item.dueOn }),
    ...(item.currency === undefined ? {} : { currency: item.currency }),
    ...(item.source === undefined ? {} : { source: item.source }),
  };
}

function delegatedText(body: unknown): string {
  if (typeof body === "string") {
    return body;
  }
  const value = record(body);
  const result = value.result;
  if (isRecord(result) && typeof result.message === "string") {
    return result.message;
  }
  return JSON.stringify(body);
}

function stringField(value: { readonly [key: string]: unknown }, key: string): string {
  const item = value[key];
  return typeof item === "string" ? item : "";
}

function record(value: unknown): { readonly [key: string]: unknown } {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function factsInReply(text: string): Fact[] {
  return factsFromTask(text);
}
