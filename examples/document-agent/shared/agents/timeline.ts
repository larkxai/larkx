import { DOCUMENT_AGENT, agentLabel } from "./names.js";

export interface TimelineEvent {
  readonly type?: string;
  readonly payload: { readonly [key: string]: unknown };
}

export interface TimelineRow {
  readonly agent: string;
  readonly label: string;
  readonly phase: "started" | "tool" | "completed" | "recovered" | "failed" | "cancelled";
  readonly tool?: string;
  readonly childRunId?: string;
  readonly durationMs?: number;
  readonly status?: string;
}

export function timelineFromHistory(
  parent: readonly TimelineEvent[],
  children: ReadonlyMap<string, readonly TimelineEvent[]>,
): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const event of parent) {
    const kind = stringValue(event.payload, "kind");
    if (event.type === "STEP_COMPLETED" && kind === "tool") {
      const tool = stringValue(event.payload, "toolName");
      if (tool.length > 0) {
        rows.push({
          agent: DOCUMENT_AGENT,
          label: agentLabel(DOCUMENT_AGENT),
          phase: "tool",
          tool,
        });
      }
    }
    if (event.type === "STEP_STARTED" && kind === "agent") {
      const agent = stringValue(event.payload, "delegatedAgent");
      const childRunId = stringValue(event.payload, "childRunId");
      rows.push({
        agent,
        label: agentLabel(agent),
        phase: "started",
        ...(childRunId.length === 0 ? {} : { childRunId }),
      });
      const child = childRunId.length === 0 ? [] : (children.get(childRunId) ?? []);
      for (const childEvent of child) {
        if (
          childEvent.type === "STEP_COMPLETED" &&
          stringValue(childEvent.payload, "kind") === "tool"
        ) {
          const tool = stringValue(childEvent.payload, "toolName");
          if (tool.length > 0) {
            rows.push({ agent, label: agentLabel(agent), phase: "tool", tool });
          }
        }
      }
    }
    if (event.type === "STEP_COMPLETED" && kind === "agent") {
      const agent = stringValue(event.payload, "delegatedAgent");
      const recovered = event.payload.recovered === true;
      const duration = event.payload.durationMs;
      const status = typeof event.payload.status === "string" ? event.payload.status : "";
      rows.push({
        agent,
        label: agentLabel(agent),
        phase: agentPhase(status, recovered),
        ...(typeof duration === "number" ? { durationMs: duration } : {}),
        ...(status.length === 0 ? {} : { status }),
      });
    }
  }
  return rows;
}

export function phaseLabel(phase: TimelineRow["phase"], tool?: string): string {
  if (phase === "tool") {
    if (tool === "list_documents") {
      return "Listing documents";
    }
    if (tool === "read_document") {
      return "Reading document";
    }
    if (tool === "save_checklist") {
      return "Creating checklist";
    }
    if (tool === "read_saved_result") {
      return "Reading saved checklist";
    }
    return tool ?? "Tool";
  }
  if (phase === "recovered") {
    return "Recovered";
  }
  if (phase === "failed") {
    return "Failed";
  }
  if (phase === "cancelled") {
    return "Cancelled";
  }
  if (phase === "started") {
    return "Started";
  }
  return "Completed";
}

function agentPhase(status: string, recovered: boolean): TimelineRow["phase"] {
  if (status === "FAILED") {
    return "failed";
  }
  if (status === "CANCELLED") {
    return "cancelled";
  }
  return recovered ? "recovered" : "completed";
}

function stringValue(payload: { readonly [key: string]: unknown }, key: string): string {
  const value = payload[key];
  return typeof value === "string" ? value : "";
}
