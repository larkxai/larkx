export const DOCUMENT_AGENT = "document-agent";
export const TASK_AGENT = "task-agent";

export const AGENT_LABELS: Record<string, string> = {
  [DOCUMENT_AGENT]: "Document Agent",
  [TASK_AGENT]: "Task Agent",
};

export function agentLabel(name: string): string {
  return AGENT_LABELS[name] ?? name;
}
