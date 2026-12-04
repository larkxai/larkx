export type Cadence = "monthly" | "one-time";
export type FactKind = "money" | "date";
export type MoneyRole = "income" | "expense";

export interface Fact {
  readonly source: string;
  readonly label: string;
  readonly kind: FactKind;
  readonly raw: string;
  readonly amount?: number;
  readonly currency?: "EUR" | "USD";
  readonly cadence?: Cadence;
  readonly role?: MoneyRole;
  readonly date?: string;
  readonly incomeAvailability?: boolean;
}

export interface BudgetItem {
  readonly label: string;
  readonly amount: number;
  readonly cadence: Cadence;
  readonly availableOn?: string;
  readonly dueOn?: string;
  readonly currency?: "EUR" | "USD";
  readonly source?: string;
}

export interface BudgetInput {
  readonly income: readonly BudgetItem[];
  readonly expenses: readonly BudgetItem[];
}

export interface Conflict {
  readonly label: string;
  readonly dueOn: string;
  readonly incomeLabel: string;
  readonly incomeOn: string;
  readonly daysBeforeIncome: number;
  readonly source?: string;
}

export interface Budget {
  readonly monthlyIncome: number;
  readonly monthlyExpenses: number;
  readonly monthlyRemainder: number;
  readonly oneTimeIncome: number;
  readonly oneTimeExpenses: number;
  readonly annualRent: number | null;
  readonly conflicts: readonly Conflict[];
  readonly currency: "EUR" | "USD";
}

export interface ChecklistItem {
  readonly priority: number;
  readonly text: string;
  readonly source: string;
}

export interface ActionPlan {
  readonly title: string;
  readonly report: string;
  readonly items: readonly ChecklistItem[];
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
] as const;

const LONG_DATE =
  "(January|February|March|April|May|June|July|August|September|October|November|December)\\s+([0-9]{1,2}),\\s*([0-9]{4})";
const ISO_DATE = "([0-9]{4})-([0-9]{2})-([0-9]{2})";
const MONEY =
  "(?:€|EUR)\\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]+)?|[0-9]+(?:\\.[0-9]+)?)|\\$\\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]+)?|[0-9]+(?:\\.[0-9]+)?)|([0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]+)?|[0-9]+(?:\\.[0-9]+)?)\\s*(?:€|EUR)";

export function extractFacts(source: string, text: string): Fact[] {
  const facts: Fact[] = [];
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim();
    if (raw.length === 0 || raw.startsWith("#")) {
      continue;
    }
    const label = raw.includes(":") ? raw.slice(0, raw.indexOf(":")).trim() : raw;
    const dates = datesIn(raw);
    const money = moneyIn(raw);
    if (money.length === 0 && dates.length === 0) {
      continue;
    }
    const date = dates[0];
    if (money.length === 0 && date !== undefined) {
      facts.push({
        source,
        label,
        kind: "date",
        raw,
        date,
        incomeAvailability: isIncomeLabel(label),
      });
      continue;
    }
    for (const found of money) {
      facts.push({
        source,
        label,
        kind: "money",
        raw,
        amount: found.amount,
        currency: found.currency,
        cadence: /monthly|per month/i.test(raw) ? "monthly" : "one-time",
        role: isIncomeLabel(`${label} ${raw}`) ? "income" : "expense",
        ...(date === undefined ? {} : { date }),
      });
    }
  }
  return facts;
}

export function factsFromTask(text: string): Fact[] {
  const embedded = embeddedFacts(text);
  if (embedded.length > 0) {
    return embedded;
  }
  const decoded = decodeContext(text);
  if (decoded !== undefined) {
    const nested = embeddedFacts(decoded);
    if (nested.length > 0) {
      return nested;
    }
    const extracted = extractFacts("task", decoded);
    if (extracted.length > 0) {
      return extracted;
    }
  }
  return extractFacts("task", text);
}

export function computeBudget(input: BudgetInput): Budget {
  let monthlyIncome = 0;
  let monthlyExpenses = 0;
  let oneTimeIncome = 0;
  let oneTimeExpenses = 0;
  let annualRent: number | null = null;
  let currency: "EUR" | "USD" = "EUR";
  const incomeDates: Array<{ label: string; date: string }> = [];
  for (const item of input.income) {
    currency = item.currency ?? currency;
    if (item.cadence === "monthly") {
      monthlyIncome += item.amount;
    } else {
      oneTimeIncome += item.amount;
    }
    if (item.availableOn !== undefined) {
      incomeDates.push({ label: item.label, date: item.availableOn });
    }
  }
  for (const item of input.expenses) {
    currency = item.currency ?? currency;
    if (item.cadence === "monthly") {
      monthlyExpenses += item.amount;
      if (/rent/i.test(item.label)) {
        annualRent = convertPeriod(item.amount, "month", "year");
      }
    } else {
      oneTimeExpenses += item.amount;
    }
  }
  incomeDates.sort((left, right) => left.date.localeCompare(right.date));
  const firstIncome = incomeDates[0];
  const conflicts: Conflict[] = [];
  if (firstIncome !== undefined) {
    for (const item of input.expenses) {
      if (item.dueOn === undefined || item.dueOn >= firstIncome.date) {
        continue;
      }
      conflicts.push({
        label: item.label,
        dueOn: item.dueOn,
        incomeLabel: firstIncome.label,
        incomeOn: firstIncome.date,
        daysBeforeIncome: daysBetween(item.dueOn, firstIncome.date),
        ...(item.source === undefined ? {} : { source: item.source }),
      });
    }
  }
  return {
    monthlyIncome,
    monthlyExpenses,
    monthlyRemainder: monthlyIncome - monthlyExpenses,
    oneTimeIncome,
    oneTimeExpenses,
    annualRent,
    conflicts,
    currency,
  };
}

export function budgetInputFromFacts(facts: readonly Fact[]): BudgetInput {
  const income: BudgetItem[] = [];
  const expenses: BudgetItem[] = [];
  const incomeDates = facts.filter(
    (fact) => fact.kind === "date" && fact.incomeAvailability === true && fact.date,
  );
  for (const fact of facts) {
    if (
      fact.kind !== "money" ||
      fact.amount === undefined ||
      fact.cadence === undefined ||
      fact.role === undefined
    ) {
      continue;
    }
    const dated = fact.date;
    if (fact.role === "income") {
      income.push({
        label: fact.label,
        amount: fact.amount,
        cadence: fact.cadence,
        currency: fact.currency ?? "EUR",
        source: fact.source,
        ...(dated === undefined ? {} : { availableOn: dated }),
      });
      continue;
    }
    expenses.push({
      label: fact.label,
      amount: fact.amount,
      cadence: fact.cadence,
      currency: fact.currency ?? "EUR",
      source: fact.source,
      ...(dated === undefined ? {} : { dueOn: dated }),
    });
  }
  for (const fact of facts) {
    if (fact.kind !== "date" || fact.date === undefined || fact.incomeAvailability === true) {
      continue;
    }
    const related = expenses.find(
      (item) =>
        item.source === fact.source &&
        sharesTopic(item.label, fact.label) &&
        item.dueOn === undefined,
    );
    if (related !== undefined) {
      expenses[expenses.indexOf(related)] = { ...related, dueOn: fact.date };
    }
  }
  if (incomeDates.length > 0) {
    const earliest = [...incomeDates].sort((left, right) =>
      (left.date ?? "").localeCompare(right.date ?? ""),
    )[0];
    if (earliest?.date !== undefined) {
      let attached = false;
      for (let index = 0; index < income.length; index += 1) {
        const item = income[index];
        if (
          item !== undefined &&
          item.availableOn === undefined &&
          /salary|income/i.test(item.label)
        ) {
          income[index] = { ...item, availableOn: earliest.date };
          attached = true;
        }
      }
      if (!attached) {
        income.push({
          label: earliest.label,
          amount: 0,
          cadence: "one-time",
          availableOn: earliest.date,
          source: earliest.source,
        });
      }
    }
  }
  return { income, expenses };
}

export function obligationConflicts(facts: readonly Fact[]): readonly Conflict[] {
  const dates = facts.filter((fact) => fact.kind === "date" && fact.date !== undefined);
  const income = dates
    .filter((fact) => fact.incomeAvailability === true)
    .sort((left, right) => (left.date ?? "").localeCompare(right.date ?? ""))[0];
  if (income?.date === undefined) {
    return computeBudget(budgetInputFromFacts(facts)).conflicts;
  }
  const conflicts: Conflict[] = [];
  for (const fact of dates) {
    if (fact.incomeAvailability === true || fact.date === undefined || fact.date >= income.date) {
      continue;
    }
    conflicts.push({
      label: fact.label,
      dueOn: fact.date,
      incomeLabel: income.label,
      incomeOn: income.date,
      daysBeforeIncome: daysBetween(fact.date, income.date),
      source: fact.source,
    });
  }
  for (const conflict of computeBudget(budgetInputFromFacts(facts)).conflicts) {
    if (!conflicts.some((item) => item.label === conflict.label && item.dueOn === conflict.dueOn)) {
      conflicts.push(conflict);
    }
  }
  return conflicts.sort((left, right) => left.dueOn.localeCompare(right.dueOn));
}

export function buildPlan(facts: readonly Fact[]): ActionPlan {
  const budget = computeBudget(budgetInputFromFacts(facts));
  const conflicts = obligationConflicts(facts);
  const summaries = documentSummaries(facts);
  const deadlines = facts
    .filter((fact) => fact.date !== undefined)
    .map((fact) => `- ${formatLong(fact.date ?? "")}: ${fact.label} (${fact.source})`);
  const conflictLines =
    conflicts.length === 0
      ? ["- None found in the attached documents."]
      : conflicts.map(
          (conflict) =>
            `- ${conflict.label} on ${formatLong(conflict.dueOn)} is ${String(conflict.daysBeforeIncome)} days before ${conflict.incomeLabel} on ${formatLong(conflict.incomeOn)} (${conflict.source ?? "documents"}).`,
        );
  const items = checklistFrom(facts, conflicts, budget);
  const moneyLines = [
    `- Monthly income: ${formatMoney(budget.monthlyIncome, budget.currency)}.`,
    `- Monthly expenses: ${formatMoney(budget.monthlyExpenses, budget.currency)}.`,
    `- Monthly remainder: ${formatMoney(budget.monthlyRemainder, budget.currency)}.`,
    `- One-time expenses: ${formatMoney(budget.oneTimeExpenses, budget.currency)}.`,
    ...(budget.annualRent === null
      ? []
      : [`- Annual rent: ${formatMoney(budget.annualRent, budget.currency)}.`]),
  ];
  const report = [
    "Document summaries",
    ...(summaries.length === 0 ? ["- No documents produced amounts or dates."] : summaries),
    "",
    "Financial overview",
    ...moneyLines,
    "",
    "Important deadlines",
    ...(deadlines.length === 0 ? ["- None found in the attached documents."] : deadlines),
    "",
    "Potential conflicts",
    ...conflictLines,
    "",
    "Prioritized checklist",
    ...items.map((item, index) => `${String(index + 1)}. ${item.text}`),
    "",
    "References",
    ...facts.map((fact) => `- ${fact.source}: ${fact.raw}`),
  ].join("\n");
  return { title: "Document action plan", report, items };
}

export function convertPeriod(amount: number, from: string, to: string): number {
  const months: Record<string, number> = { day: 1 / 30, week: 12 / 52, month: 1, year: 12 };
  const source = months[from];
  const target = months[to];
  if (source === undefined || target === undefined) {
    throw new Error(`Cannot convert ${from} to ${to}.`);
  }
  return roundMoney((amount * target) / source);
}

export function evaluateExpression(expression: string): number {
  const tokens = tokenize(expression);
  let index = 0;
  const parseExpression = (): number => {
    let value = parseTerm();
    while (tokens[index] === "+" || tokens[index] === "-") {
      const operator = tokens[index];
      index += 1;
      const right = parseTerm();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };
  const parseTerm = (): number => {
    let value = parseFactor();
    while (tokens[index] === "*" || tokens[index] === "/") {
      const operator = tokens[index];
      index += 1;
      const right = parseFactor();
      if (operator === "/" && right === 0) {
        throw new Error("Cannot divide by zero.");
      }
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  };
  const parseFactor = (): number => {
    const token = tokens[index];
    if (token === undefined) {
      throw new Error("Expression ended early.");
    }
    if (token === "(") {
      index += 1;
      const value = parseExpression();
      if (tokens[index] !== ")") {
        throw new Error("Expression is missing a closing parenthesis.");
      }
      index += 1;
      return value;
    }
    if (!/^[0-9]+(?:\.[0-9]+)?$/.test(token)) {
      throw new Error("Expression contains a value that is not a number.");
    }
    index += 1;
    return Number(token);
  };
  const value = parseExpression();
  if (index !== tokens.length) {
    throw new Error("Expression has trailing input.");
  }
  return roundMoney(value);
}

export function parseDate(value: string): string {
  const found = datesIn(value);
  const date = found[0];
  if (date === undefined) {
    throw new Error(`Cannot parse a date from "${value}".`);
  }
  return date;
}

export function compareDates(
  left: string,
  right: string,
): { readonly order: "before" | "after" | "same"; readonly days: number } {
  const days = daysBetween(parseDate(left), parseDate(right));
  return { order: days < 0 ? "before" : days > 0 ? "after" : "same", days: Math.abs(days) };
}

export function daysBetween(left: string, right: string): number {
  return Math.round((utc(parseDate(right)) - utc(parseDate(left))) / 86_400_000);
}

export function formatMoney(amount: number, currency: "EUR" | "USD"): string {
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
  return currency === "USD" ? `$${formatted}` : `€${formatted}`;
}

export function formatLong(iso: string): string {
  const [year, month, day] = iso.split("-");
  const name = MONTHS[Number(month) - 1];
  if (year === undefined || name === undefined || day === undefined) {
    return iso;
  }
  return `${name.slice(0, 1).toUpperCase()}${name.slice(1)} ${String(Number(day))}, ${year}`;
}

function documentSummaries(facts: readonly Fact[]): string[] {
  const names = [...new Set(facts.map((fact) => fact.source))];
  return names.map((name) => {
    const rows = facts.filter((fact) => fact.source === name);
    return `- ${name}: ${rows.map((fact) => fact.raw).join(" ")}`;
  });
}

function checklistFrom(
  facts: readonly Fact[],
  conflicts: readonly Conflict[],
  budget: Budget,
): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  for (const conflict of conflicts) {
    const money = facts.find((fact) => fact.label === conflict.label && fact.amount !== undefined);
    const amount =
      money?.amount === undefined
        ? ""
        : ` of ${formatMoney(money.amount, money.currency ?? budget.currency)}`;
    items.push({
      priority: 1,
      source: conflict.source ?? money?.source ?? "documents",
      text: `Handle ${conflict.label}${amount} by ${formatLong(conflict.dueOn)}. It falls before ${conflict.incomeLabel} on ${formatLong(conflict.incomeOn)}.`,
    });
  }
  for (const fact of facts) {
    if (
      fact.date === undefined ||
      conflicts.some((conflict) => conflict.label === fact.label && conflict.dueOn === fact.date)
    ) {
      continue;
    }
    items.push({
      priority: 2,
      source: fact.source,
      text: `${fact.label} on ${formatLong(fact.date)}.`,
    });
  }
  for (const fact of facts) {
    if (fact.kind !== "money" || fact.cadence !== "monthly" || fact.amount === undefined) {
      continue;
    }
    items.push({
      priority: 3,
      source: fact.source,
      text: `Recurring ${fact.label}: ${formatMoney(fact.amount, fact.currency ?? budget.currency)} each month.`,
    });
  }
  return items.sort(
    (left, right) => left.priority - right.priority || left.text.localeCompare(right.text),
  );
}

function embeddedFacts(text: string): Fact[] {
  const facts: Fact[] = [];
  const marker = '"facts"';
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf(marker, from);
    if (at < 0) {
      break;
    }
    const bracket = text.indexOf("[", at);
    if (bracket < 0) {
      break;
    }
    const end = matchingBracket(text, bracket);
    if (end < 0) {
      break;
    }
    try {
      collectFacts(JSON.parse(text.slice(bracket, end + 1)) as unknown, facts);
    } catch {
      // A later facts array may still be valid JSON.
    }
    from = at + marker.length;
  }
  return facts;
}

function decodeContext(text: string): string | undefined {
  const marker = "Context:\n";
  const at = text.indexOf(marker);
  if (at < 0) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(text.slice(at + marker.length)) as unknown;
    if (typeof parsed === "object" && parsed !== null && "context" in parsed) {
      const context = (parsed as { context?: unknown }).context;
      return typeof context === "string" ? context : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function matchingBracket(text: string, start: number): number {
  let depth = 0;
  let quote = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        quote = false;
      }
      continue;
    }
    if (character === '"') {
      quote = true;
    } else if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function collectFacts(value: unknown, facts: Fact[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      const fact = readFact(item);
      if (fact !== undefined) {
        facts.push(fact);
      } else {
        collectFacts(item, facts);
      }
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) {
      collectFacts(item, facts);
    }
  }
}

function readFact(value: unknown): Fact | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as { readonly [key: string]: unknown };
  if (
    typeof record.source !== "string" ||
    typeof record.label !== "string" ||
    typeof record.raw !== "string"
  ) {
    return undefined;
  }
  if (record.kind !== "money" && record.kind !== "date") {
    return undefined;
  }
  return {
    source: record.source,
    label: record.label,
    kind: record.kind,
    raw: record.raw,
    ...(typeof record.amount === "number" ? { amount: record.amount } : {}),
    ...(record.currency === "EUR" || record.currency === "USD"
      ? { currency: record.currency }
      : {}),
    ...(record.cadence === "monthly" || record.cadence === "one-time"
      ? { cadence: record.cadence }
      : {}),
    ...(record.role === "income" || record.role === "expense" ? { role: record.role } : {}),
    ...(typeof record.date === "string" ? { date: record.date } : {}),
    ...(record.incomeAvailability === true ? { incomeAvailability: true } : {}),
  };
}

function datesIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(new RegExp(LONG_DATE, "gi"))) {
    const month = MONTHS.indexOf(match[1]!.toLowerCase() as (typeof MONTHS)[number]) + 1;
    const iso = isoDate(Number(match[3]), month, Number(match[2]));
    if (iso !== undefined) {
      found.push(iso);
    }
  }
  for (const match of text.matchAll(new RegExp(ISO_DATE, "g"))) {
    const iso = isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
    if (iso !== undefined) {
      found.push(iso);
    }
  }
  return found;
}

function moneyIn(text: string): Array<{ amount: number; currency: "EUR" | "USD" }> {
  const found: Array<{ amount: number; currency: "EUR" | "USD" }> = [];
  for (const match of text.matchAll(new RegExp(MONEY, "gi"))) {
    const raw = match[1] ?? match[2] ?? match[3];
    if (raw === undefined) {
      continue;
    }
    const amount = Number(raw.replaceAll(",", ""));
    if (!Number.isFinite(amount)) {
      continue;
    }
    found.push({ amount, currency: match[2] !== undefined ? "USD" : "EUR" });
  }
  return found;
}

function isoDate(year: number, month: number, day: number): string | undefined {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return undefined;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return undefined;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function utc(iso: string): number {
  const [year, month, day] = iso.split("-").map(Number);
  return Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1);
}

function isIncomeLabel(label: string): boolean {
  return /salary|income|wage/i.test(label);
}

function sharesTopic(left: string, right: string): boolean {
  const words = left
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3);
  const other = right.toLowerCase();
  return words.some((word) => other.includes(word));
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function tokenize(expression: string): string[] {
  const tokens: string[] = [];
  const pattern = /\s*([0-9]+(?:\.[0-9]+)?|[()+*/-])\s*/g;
  let consumed = 0;
  for (const match of expression.matchAll(pattern)) {
    if (match.index !== consumed) {
      throw new Error("Expression contains a character that is not arithmetic.");
    }
    tokens.push(match[1] ?? "");
    consumed = (match.index ?? 0) + match[0].length;
  }
  if (consumed !== expression.length) {
    throw new Error("Expression contains a character that is not arithmetic.");
  }
  return tokens;
}
