export const ORCHESTRATOR = "orchestrator";
export const DOCUMENT_AGENT = "document-agent";
export const FINANCIAL_AGENT = "financial-agent";
export const DEADLINE_AGENT = "deadline-agent";
export const ACTION_AGENT = "action-plan-agent";

export const AGENT_LABELS: Record<string, string> = {
  [ORCHESTRATOR]: "Orchestrator",
  [DOCUMENT_AGENT]: "Document Agent",
  [FINANCIAL_AGENT]: "Financial Agent",
  [DEADLINE_AGENT]: "Deadline Agent",
  [ACTION_AGENT]: "Action Plan Agent",
};

export function agentLabel(name: string): string {
  return AGENT_LABELS[name] ?? name;
}

const SPECIALISTS = [DOCUMENT_AGENT, FINANCIAL_AGENT, DEADLINE_AGENT, ACTION_AGENT] as const;

export function selectSpecialists(request: string): string[] {
  const text = request.toLowerCase();
  const selected: string[] = [];
  const wantsDocuments = /document|agreement|contract|itinerary|clause|attach|read/.test(text);
  const wantsMoney =
    /financ|obligat|\brent\b|salary|deposit|budget|expense|income|\bcost\b|€|\$/.test(text);
  const wantsDates = /deadline|date|when|schedule|conflict|move-in|due/.test(text);
  const wantsPlan = /action plan|checklist|priorit|save a|plan/.test(text);
  const analyze = /analy[sz]e/.test(text);
  if (wantsDocuments || analyze || wantsMoney || wantsDates) {
    selected.push(DOCUMENT_AGENT);
  }
  if (wantsMoney || analyze) {
    selected.push(FINANCIAL_AGENT);
  }
  if (wantsDates || analyze || /conflict/.test(text)) {
    selected.push(DEADLINE_AGENT);
  }
  if (wantsPlan || analyze) {
    selected.push(ACTION_AGENT);
  }
  return SPECIALISTS.filter((name) => selected.includes(name));
}
