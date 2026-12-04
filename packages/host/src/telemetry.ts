import {
  createCloudTelemetry,
  createMemoryTelemetryStore,
  nodeInstallationMetadata,
  reactNativeInstallationMetadata,
  readTelemetryResponse,
  type JournalDocument,
  type JournalEvent,
  type JournalSlice,
  type JournalStep,
  type TelemetryStateStore,
} from "@larkxai/telemetry";

import type { JsonValue } from "@larkxai/protocol";

import { secureFailure, type SecureHttp } from "./secure-http.js";

export interface HostObservation {
  readonly source: "host";
  readonly type:
    | "runtime-initialized"
    | "runtime-closed"
    | "foreground"
    | "background"
    | "connectivity-lost"
    | "connectivity-restored";
  readonly timestamp: number;
}

export interface TelemetryDeliveryStatus {
  readonly enabled: boolean;
  readonly phase: "disabled" | "idle" | "pending" | "offline" | "unauthorized";
  readonly pendingEvents: number;
  readonly lastSyncedAt: number | null;
  readonly lastError: string | null;
  readonly installationId: string | null;
  readonly observations: readonly HostObservation[];
  readonly droppedObservations: number;
  /** True when more than the documented export window is still waiting in the journal. */
  readonly exportBehind: boolean;
  /** Runs Cloud permanently rejected. They are not counted as synchronized. */
  readonly rejectedRuns: number;
}

export interface TelemetryExporter {
  start(): void;
  /** Called once after start, before the runtime accepts work. */
  prepare?(): Promise<void>;
  setActive?(active: boolean): void;
  flush(options?: { readonly manual?: boolean }): Promise<{
    readonly delivered: boolean;
    readonly phase: string;
    readonly error: string | null;
  }>;
  stop(): Promise<void>;
  current(): {
    readonly phase: string;
    readonly pendingEvents: number;
    readonly lastError: string | null;
    readonly lastSyncedAt: number | null;
    readonly installationId?: string | null;
    readonly rejectedRuns?: number;
  };
}

/** Technical labels a device may report. Hardware identifiers are not part of this type. */
export interface TelemetryInstallationMetadata {
  readonly appName?: string;
  readonly appVersion?: string;
  readonly platform?: string;
  readonly osName?: string;
  readonly osVersion?: string;
  readonly deviceModel?: string;
  readonly sdkVersion?: string;
}

/**
 * Durable export cursor. The Node and React Native SDKs provide one beside the
 * agent database. Callers do not need to construct the document.
 */
export interface TelemetryCursorStore {
  load(): Promise<unknown>;
  /**
   * Writes the document when the stored revision equals `expectedRevision`.
   * Returns false when another writer stored a newer revision.
   */
  save(document: unknown, expectedRevision: number): Promise<boolean>;
}

export interface LarkxCloudOptions {
  readonly projectId: string;
  readonly apiKey: string;
  /** Cloud origin. Defaults to `https://cloud.larkx.ai`. The client posts `/v1/telemetry/batches`. */
  readonly endpoint?: string;
  /** Defaults to `projectId`. Sent as `source.appId`. Cloud authorizes the ingestion key, not this field. */
  readonly appId?: string;
  readonly flushIntervalMs?: number;
  readonly batchSize?: number;
  readonly requestTimeoutMs?: number;
  readonly metadata?: TelemetryInstallationMetadata;
  /**
   * UUID factory for installation and batch ids.
   * React Native supplies `expo-crypto` `randomUUID`. Tests may inject a deterministic factory.
   * The time-and-counter fallback is not used.
   */
  readonly createId?: () => string;
  /** SHA-256 hex for the destination id. Hermes can pass `expo-crypto`. */
  readonly sha256?: (data: Uint8Array) => Promise<string>;
}

export interface LarkxCloudTelemetry extends LarkxCloudOptions {
  readonly kind: "larkx-cloud";
}

export type TelemetryConfig = LarkxCloudTelemetry | { readonly exporter: TelemetryExporter };

export function larkxCloud(options: LarkxCloudOptions): LarkxCloudTelemetry {
  return { kind: "larkx-cloud", ...options };
}

const OBSERVATION_LIMIT = 32;
const EXPORT_WINDOW = 2000;
const DEFAULT_ENDPOINT = "https://cloud.larkx.ai";

interface JournalCall {
  call(method: string, args: Record<string, JsonValue>): Promise<string>;
  now(): number;
  online(): boolean | Promise<boolean>;
}

interface SessionOptions {
  readonly config: TelemetryConfig;
  readonly state?: TelemetryCursorStore;
  readonly runtimeName: "node" | "react-native";
  readonly journal: JournalCall;
  readonly http?: SecureHttp;
}

export class TelemetrySession {
  private readonly exporter: TelemetryExporter;
  private readonly journal: JournalCall;
  private readonly observations: HostObservation[] = [];
  private droppedObservations = 0;
  private lastOnline: boolean | null = null;

  constructor(options: SessionOptions) {
    this.journal = options.journal;
    this.exporter = openExporter(options);
  }

  async start(): Promise<void> {
    this.note("runtime-initialized");
    this.exporter.start();
    try {
      await this.exporter.prepare?.();
    } catch {
      // A failed anchor is retried on flush. It does not block the runtime.
    }
  }

  setForeground(foreground: boolean): void {
    this.note(foreground ? "foreground" : "background");
    this.exporter.setActive?.(foreground);
  }

  async flush(): Promise<void> {
    await this.noteConnectivity();
    try {
      await this.exporter.flush({ manual: true });
    } catch {
      // Delivery never fails the caller.
    }
  }

  async stop(): Promise<void> {
    this.note("runtime-closed");
    try {
      await this.exporter.stop();
    } catch {
      // Closing aborts delivery. It does not wait for the collector.
    }
  }

  status(): TelemetryDeliveryStatus {
    const current = this.exporter.current();
    const phase = current.phase;
    return {
      enabled: true,
      phase:
        phase === "idle" || phase === "pending" || phase === "offline" || phase === "unauthorized"
          ? phase
          : "pending",
      pendingEvents: current.pendingEvents,
      lastSyncedAt: current.lastSyncedAt,
      lastError: current.lastError,
      installationId: current.installationId ?? null,
      observations: [...this.observations],
      droppedObservations: this.droppedObservations,
      exportBehind: current.pendingEvents > EXPORT_WINDOW,
      rejectedRuns: current.rejectedRuns ?? 0,
    };
  }

  private note(type: HostObservation["type"]): void {
    this.observations.push({ source: "host", type, timestamp: this.journalNow() });
    if (this.observations.length > OBSERVATION_LIMIT) {
      this.observations.shift();
      this.droppedObservations += 1;
    }
  }

  private journalNow(): number {
    return this.journal.now();
  }

  private async noteConnectivity(): Promise<void> {
    let online = true;
    try {
      online = await this.journal.online();
    } catch {
      online = false;
    }
    if (this.lastOnline !== null && this.lastOnline !== online) {
      this.note(online ? "connectivity-restored" : "connectivity-lost");
    }
    this.lastOnline = online;
  }
}

function openExporter(options: SessionOptions): TelemetryExporter {
  if ("exporter" in options.config) {
    return options.config.exporter;
  }
  const cloud = options.config;
  const projectId = cloud.projectId.trim();
  if (projectId.length === 0 || projectId.length > 80) {
    throw new Error("LarkX Cloud projectId must be 1-80 characters.");
  }
  const hooks = telemetryHooks();
  return createCloudTelemetry({
    endpoint: (cloud.endpoint ?? DEFAULT_ENDPOINT).replace(/\/+$/, ""),
    apiKey: cloud.apiKey,
    appId: cloud.appId ?? projectId,
    runtime: options.runtimeName,
    journal: {
      listHeads: () => listHeads(options.journal),
      readSlice: (runId, afterSequence, limit) =>
        readSlice(options.journal, runId, afterSequence, limit),
    },
    state: (options.state as TelemetryStateStore | undefined) ?? createMemoryTelemetryStore(),
    metadata:
      cloud.metadata ??
      (options.runtimeName === "react-native"
        ? reactNativeInstallationMetadata({})
        : nodeInstallationMetadata()),
    intervalMs: cloud.flushIntervalMs ?? 15_000,
    ...(cloud.createId === undefined ? {} : { createId: cloud.createId }),
    ...(cloud.sha256 === undefined ? {} : { sha256: cloud.sha256 }),
    ...(cloud.batchSize === undefined ? {} : { maxEvents: cloud.batchSize }),
    ...(cloud.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: cloud.requestTimeoutMs }),
    fetch: async (url, init) => {
      let online = true;
      try {
        online = await options.journal.online();
      } catch {
        online = false;
      }
      if (!online) {
        return {
          status: 0,
          async text() {
            return "";
          },
        };
      }
      return options.http === undefined
        ? defaultFetch(url, init)
        : secureTelemetryFetch(options.http, url, init);
    },
    ...(hooks.beforeRequest ? { beforeRequest: hooks.beforeRequest } : {}),
    ...(hooks.beforeCheckpoint ? { beforeCheckpoint: hooks.beforeCheckpoint } : {}),
  });
}

async function listHeads(
  journal: JournalCall,
): Promise<
  readonly { readonly runId: string; readonly updatedAt: number; readonly maxSequence: number }[]
> {
  const parsed = JSON.parse(await journal.call("journalHeads", {})) as { runs?: unknown };
  if (!Array.isArray(parsed.runs)) {
    return [];
  }
  const runs = [];
  for (const entry of parsed.runs) {
    if (!isRecord(entry) || typeof entry.runId !== "string") {
      continue;
    }
    runs.push({
      runId: entry.runId,
      updatedAt: numberOf(entry.updatedAt),
      maxSequence: numberOf(entry.maxSequence),
    });
  }
  return runs;
}

async function readSlice(
  journal: JournalCall,
  runId: string,
  afterSequence: number,
  limit: number,
): Promise<JournalSlice | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      await journal.call("eventPage", {
        runId,
        afterSequence,
        limit,
      }),
    );
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isRecord(parsed.run) || typeof parsed.run.runId !== "string") {
    return null;
  }
  const runRecord = parsed.run;
  const recordedRunId = parsed.run.runId;
  const blocked =
    typeof runRecord.blockedReason === "string" ? reasonCode(runRecord.blockedReason) : null;
  const status = typeof runRecord.status === "string" ? runRecord.status : "RUNNING";
  const events: JournalEvent[] = [];
  if (Array.isArray(parsed.events)) {
    for (const entry of parsed.events) {
      const event = projectEvent(runId, entry);
      if (event) {
        events.push(event);
      }
    }
  }
  return {
    run: {
      runId: recordedRunId,
      workflowName: typeof runRecord.workflowName === "string" ? runRecord.workflowName : "agent",
      workflowVersion: numberOf(runRecord.workflowVersion),
      status: status as JournalDocument["run"]["status"],
      dataPolicy: runRecord.dataPolicy === "cloud-allowed" ? "cloud-allowed" : "device-only",
      protocolVersion: numberOf(runRecord.protocolVersion) || 1,
      createdAt: numberOf(runRecord.createdAt),
      updatedAt: numberOf(runRecord.updatedAt),
      cancelRequested: runRecord.cancelRequested === true,
      ownershipEpoch: numberOf(runRecord.ownershipEpoch),
      ownerPresent: runRecord.hasOwner === true,
      errorCode: status === "FAILED" ? blocked : null,
      errorRetryable: null,
      blockedReasonCode: status === "BLOCKED" ? blocked : null,
    },
    steps: readSteps(parsed.steps, runId),
    attempts: [],
    events,
    maxSequence: numberOf(parsed.maxSequence),
  };
}

function projectEvent(runId: string, value: unknown): JournalEvent | null {
  if (!isRecord(value) || typeof value.eventId !== "string" || typeof value.type !== "string") {
    return null;
  }
  if (typeof value.sequence !== "number" || !isRecord(value.payload)) {
    return null;
  }
  const payload = { ...value.payload };
  // Cloud accepts execution local/cloud/hybrid and kind model/tool/remote.
  // The on-device journal keeps "agent". The exported copy does not.
  if (payload.execution === "agent") {
    payload.execution = "local";
  }
  if (payload.kind === "agent") {
    delete payload.kind;
  }
  return {
    eventId: value.eventId,
    runId,
    sequence: value.sequence,
    type: value.type as JournalEvent["type"],
    createdAt: numberOf(value.createdAt),
    payload: payload as JournalEvent["payload"],
  };
}

function readSteps(value: unknown, runId: string): JournalStep[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const steps: JournalStep[] = [];
  for (const parsed of value) {
    if (!isRecord(parsed) || typeof parsed.stepKey !== "string") {
      continue;
    }
    // Cloud's execution-target set is local, cloud, and hybrid. A local child
    // agent stays "agent" in the on-device history and is projected as local.
    const execution =
      parsed.executionTarget === "hybrid" || parsed.executionTarget === "cloud"
        ? parsed.executionTarget
        : "local";
    const effect =
      parsed.effectType === "idempotent" || parsed.effectType === "non-idempotent"
        ? parsed.effectType
        : "pure";
    steps.push({
      runId,
      stepKey: parsed.stepKey,
      stepOrder: numberOf(parsed.stepOrder),
      status: typeof parsed.status === "string" ? parsed.status : "PENDING",
      executionTarget: execution,
      selectedTarget: parsed.selectedTarget === "cloud" ? "cloud" : "local",
      effectType: effect,
      attemptCount: numberOf(parsed.attemptCount),
      operationId: typeof parsed.operationId === "string" ? parsed.operationId : "",
      descriptor: { effects: effect, execution, timeoutMs: null },
      nextAttemptAt: null,
      errorCode: null,
      errorRetryable: null,
      createdAt: 0,
      updatedAt: 0,
    });
  }
  return steps;
}

function reasonCode(text: string): string | null {
  if (!text.startsWith("{")) {
    return null;
  }
  try {
    const parsed = JSON.parse(text) as { code?: unknown };
    if (typeof parsed.code === "string" && /^[a-z0-9_]{1,80}$/.test(parsed.code)) {
      return parsed.code;
    }
  } catch {
    return null;
  }
  return null;
}

function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function telemetryHooks(): {
  beforeRequest?: () => void | Promise<void>;
  beforeCheckpoint?: () => void | Promise<void>;
} {
  const hooks = (
    globalThis as {
      __larkxTelemetryHooks?: {
        beforeRequest?: () => void | Promise<void>;
        beforeCheckpoint?: () => void | Promise<void>;
      };
    }
  ).__larkxTelemetryHooks;
  return hooks ?? {};
}

async function defaultFetch(
  url: string,
  init: {
    readonly method: "POST";
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly signal: AbortSignal;
  },
): Promise<{ readonly status: number; text(): Promise<string> }> {
  const response = await fetch(url, { ...init, redirect: "manual" });
  return readTelemetryResponse(response, url);
}

async function secureTelemetryFetch(
  http: SecureHttp,
  url: string,
  init: {
    readonly method: "POST";
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly signal: AbortSignal;
  },
): Promise<{
  readonly status: number;
  readonly headers?: { get(name: string): string | null };
  text(): Promise<string>;
}> {
  const result = await http.request({
    url,
    method: "POST",
    headers: init.headers,
    body: init.body,
    timeoutMs: 60_000,
    signal: init.signal,
    maxResponseBytes: 65_536,
  });
  if (!result.ok) {
    if (result.error === "redirect") {
      return {
        status: result.status ?? 302,
        async text() {
          return "";
        },
      };
    }
    throw secureFailure(result.error);
  }
  if (result.status >= 300 && result.status < 400) {
    return {
      status: result.status,
      async text() {
        return "";
      },
    };
  }
  const headers = result.headers;
  return {
    status: result.status,
    headers: {
      get(name: string) {
        return headers[name.toLowerCase()] ?? null;
      },
    },
    async text() {
      return result.body;
    },
  };
}

export function disabledTelemetryStatus(): TelemetryDeliveryStatus {
  return {
    enabled: false,
    phase: "disabled",
    pendingEvents: 0,
    lastSyncedAt: null,
    lastError: null,
    installationId: null,
    observations: [],
    droppedObservations: 0,
    exportBehind: false,
    rejectedRuns: 0,
  };
}
