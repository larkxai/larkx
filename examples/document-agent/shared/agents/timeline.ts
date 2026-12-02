import { agentLabel } from "./names.js";

export interface TimelineEvent {
  readonly type?: string;
  readonly payload: { readonly [key: string]: unknown };
}

export interface TimelineRow {
  readonly agent: string;
  readonly label: string;
  readonly phase: "started" | "tool" | "completed" | "recovered";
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
      rows.push({
        agent,
        label: agentLabel(agent),
        phase: recovered ? "recovered" : "completed",
        ...(typeof duration === "number" ? { durationMs: duration } : {}),
        ...(typeof event.payload.status === "string" ? { status: event.payload.status } : {}),
      });
    }
  }
  return rows;
}

function stringValue(payload: { readonly [key: string]: unknown }, key: string): string {
  const value = payload[key];
  return typeof value === "string" ? value : "";
}
