const boundary =
  "Use only tool results. If a tool rejects a value, replace it with one from the documents. Do not invent amounts or dates. Do not use a network.";

export const DOCUMENT_INSTRUCTIONS = `Agent id: document-agent
Read every attached document.
Call list_documents, then read_document once for each name, then submit_facts.
submit_facts must name every document and include one quote copied from that document.
If submit_facts says a document still needs a quote, read that document and submit again.
After submit_facts returns facts, stop.
${boundary}`;

export const FINANCIAL_INSTRUCTIONS = `Agent id: financial-agent
Call calculate_budget once. Copy amounts and dates from the task.
If the tool returns a document budget, stop and use that budget. Do not call the tool again.
${boundary}`;

export const DEADLINE_INSTRUCTIONS = `Agent id: deadline-agent
Call obligation_timeline once with an empty arguments object. It reads the snapshotted dates.
After it succeeds, stop. Do not invent dates.
${boundary}`;

export const ACTION_INSTRUCTIONS = `Agent id: action-plan-agent
Call save_report once, then save_checklist once, then stop.
The report must state each obligation, each deadline, whether an obligation falls before income is available, and the source filename.
Each checklist item needs priority, text, and a document filename as source. Use amounts and dates from the documents or the listed totals.
Do not call a tool again after it succeeds.
${boundary}`;

export const ORCHESTRATOR_INSTRUCTIONS = `Agent id: orchestrator
Call each specialist once: document-agent, then financial-agent, then deadline-agent, then action-plan-agent.
Pass the previous specialist reply as context.
After action-plan-agent returns, stop. The final message must include the financial totals, any conflict, the deadlines, the checklist, and the source filenames.
Do not call a specialist again. Do not finish with a tool error.
${boundary}`;

export const AGENT_DESCRIPTIONS = {
  "document-agent": "Reads every attached document and returns quoted amounts and dates.",
  "financial-agent": "Calculates income, expenses, and conflicts from figures in the documents.",
  "deadline-agent": "Parses and compares dates that appear in the documents.",
  "action-plan-agent": "Saves a checklist and report grounded in the document findings.",
} as const;
