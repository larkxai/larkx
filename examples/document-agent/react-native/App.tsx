import { useEffect, useMemo, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Network from "expo-network";

import { cactusModel } from "@larkxai/react-native/cactus";
import {
  createRuntime,
  defineTool,
  localAgent,
  sqlite,
  type Agent,
  type HostEvent,
  type JsonSchema,
  type LocalAgent,
  type Model,
  type Runtime,
  type Tool,
} from "@larkxai/react-native";

import { DOCUMENT_AGENT, agentLabel } from "../shared/agents/names.js";
import { bindDocumentAgents } from "../shared/agents/register.js";
import { phaseLabel, timelineFromHistory, type TimelineRow } from "../shared/agents/timeline.js";
import { FLAGSHIP_PROMPT, MEETING_NOTES } from "../shared/fixtures/index.js";
import { MOBILE_MODELS, type MobileModelId } from "../shared/models.js";
import type { Json } from "../shared/json.js";
import {
  createJsonResults,
  decodeStoredDocuments,
  type StoredDocument,
} from "../shared/tools/library.js";
import { childRunIds, createCallbackSnapshotStore } from "../shared/tools/snapshots.js";
import { extractPdfText } from "../shared/tools/pdf.js";
import { AGENT_MARK, dark, light } from "./src/theme";

interface ChatMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly rows: readonly TimelineRow[];
  readonly documents?: readonly string[];
}

export function App() {
  const palette = useColorScheme() === "dark" ? dark : light;
  const [documents, setDocuments] = useState<readonly StoredDocument[]>([]);
  const [messages, setMessages] = useState<readonly ChatMessage[]>([]);
  const [draft, setDraft] = useState(FLAGSHIP_PROMPT);
  const [modelId, setModelId] = useState<MobileModelId>("qwen3-0.6b");
  const [modelStatus, setModelStatus] = useState("Preparing local model");
  const [modelReady, setModelReady] = useState(false);
  const [online, setOnline] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [holdArmed, setHoldArmed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [openSaved, setOpenSaved] = useState<string | null>(null);
  const modelRef = useRef<ReturnType<typeof cactusModel> | null>(null);
  const [interrupted, setInterrupted] = useState<string | null>(null);
  const [saved, setSaved] = useState<readonly { kind: string; id: string; body: unknown }[]>([]);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const pauseAfterAgent = useRef(false);
  const [hydrated, setHydrated] = useState(false);
  const snapshots = useMemo(
    () =>
      createCallbackSnapshotStore(
        (runId) => readLocalFile(`snapshot-${runId}.json`),
        (runId, text) => writeSnapshotFile(`snapshot-${runId}.json`, text),
      ),
    [],
  );
  const results = useMemo(
    () =>
      createJsonResults(
        () => readLocalFile("document-assistant-results.json"),
        (text) => writeLocalFile("document-assistant-results.json", text),
      ),
    [],
  );
  const styles = useMemo(() => createStyles(palette), [palette]);

  useEffect(() => {
    setDocuments(decodeStoredDocuments(readLocalFile("document-assistant-documents.json")));
    setMessages(decodeMessages(readLocalFile("document-assistant-messages.json")));
    setSaved(results.list());
    setHydrated(true);
  }, [results]);

  useEffect(() => {
    if (!hydrated) {
      return;
    }
    writeLocalFile("document-assistant-documents.json", JSON.stringify(documents));
    writeLocalFile("document-assistant-messages.json", JSON.stringify(messages));
  }, [documents, hydrated, messages]);

  useEffect(() => {
    let stop = false;
    async function refresh(): Promise<void> {
      const state = await Network.getNetworkStateAsync();
      if (!stop) {
        setOnline(state.isConnected === true);
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 4000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setModelReady(false);
    setModelStatus("Preparing local model");
    const model = cactusModel({ model: modelId });
    modelRef.current = model;
    void (async () => {
      try {
        const state = await Network.getNetworkStateAsync();
        if (state.isConnected === true) {
          if (!cancelled) {
            setModelStatus("Downloading local model");
          }
          await model.download({
            onProgress: (progress) => {
              if (!cancelled) {
                setModelStatus(`Downloading ${Math.round(progress * 100)}%`);
              }
            },
          });
        }
        if (!cancelled) {
          setModelStatus("Loading local model");
        }
        await model.init();
        if (!cancelled) {
          setModelReady(true);
          setModelStatus("Local model ready");
        }
      } catch (error) {
        if (!cancelled) {
          setModelReady(false);
          setModelStatus(error instanceof Error ? error.message : "Local model unavailable");
        }
      }
    })();
    return () => {
      cancelled = true;
      void model.destroy();
      modelRef.current = null;
    };
  }, [modelId]);

  useEffect(() => {
    let runtime: Runtime | undefined;
    let cancelled = false;
    void (async () => {
      runtime = await createRuntime({
        storage: sqlite("document-assistant.sqlite"),
        ownerId: "document-assistant",
        leaseMs: 0,
      });
      const runs = await runtime.listRuns();
      const pending = runs.find(
        (run) =>
          run.workflowName === DOCUMENT_AGENT &&
          !["COMPLETED", "FAILED", "CANCELLED"].includes(run.status),
      );
      if (!cancelled && pending !== undefined) {
        await restoreSnapshotAliases(runtime, pending.runId, snapshots);
        const rows = await recoveredRows(runtime, pending.runId);
        if (!cancelled) {
          setInterrupted(pending.runId);
          setMessages((current) => updateAssistant(current, pending.runId, rows));
        }
      }
      await runtime.close();
      runtime = undefined;
    })();
    return () => {
      cancelled = true;
      void runtime?.close();
    };
  }, [snapshots]);

  async function send(resumeId?: string): Promise<void> {
    const prompt = draft.trim();
    if (!resumeId && prompt.length === 0) {
      return;
    }
    const model = modelRef.current;
    if (model === null || !modelReady) {
      setNotice(
        "The local model is not ready. Download finishes before a run, and offline execution does not download it.",
      );
      return;
    }
    setBusy(true);
    setNotice(null);
    setInterrupted(null);
    const localDocuments = documents;
    if (!resumeId) {
      setMessages((current) => [
        ...current,
        {
          id: `user-${Date.now()}`,
          role: "user",
          text: prompt,
          rows: [],
          documents: localDocuments.map((item) => item.name),
        },
      ]);
    }
    let runtime: Runtime | undefined;
    try {
      runtime = await createRuntime({
        storage: sqlite("document-assistant.sqlite"),
        ownerId: "document-assistant",
        leaseMs: 0,
      });
      const bound = bindDocumentAgents<Tool, LocalAgent, Agent>(snapshots, results, {
        model,
        defineTool: (tool) =>
          defineTool({
            name: tool.name,
            description: tool.description,
            effects: tool.effects,
            schema: tool.schema as JsonSchema,
            handler: (input, context) => tool.handler(input as Json, context),
          }),
        localAgent: (agent, spec) =>
          localAgent(agent, { description: spec.description, schema: spec.schema as JsonSchema }),
        createAgent: (plan) =>
          runtime!.createAgent({
            name: plan.name,
            version: plan.version,
            instructions: plan.instructions,
            model: plan.model as Model,
            tools: [...plan.tools],
            agents: [...plan.agents],
            maxIterations: plan.maxIterations,
            maxToolCalls: plan.maxToolCalls,
            maxContextChars: plan.maxContextChars,
          }),
      });
      const rows: TimelineRow[] = [];
      const names = new Map<string, string>();
      runtime.holdExecution(async (event) => {
        if (event.type === "run-started" && resumeId === undefined) {
          snapshots.capture(event.runId, localDocuments);
        }
        if (event.type === "agent-requested" && event.childRunId !== undefined) {
          snapshots.alias(event.childRunId, event.runId);
        }
        if (
          pauseAfterAgent.current &&
          event.type === "agent-committed" &&
          event.toolName === "task-agent"
        ) {
          pauseAfterAgent.current = false;
          setHoldArmed(false);
          setModelStatus("Interrupted");
          await new Promise<void>(() => undefined);
        }
      });
      const active =
        resumeId === undefined
          ? await bound.documentAgent.start({
              message:
                localDocuments.length === 0
                  ? prompt
                  : `${prompt}\n\nAttached documents:\n${localDocuments.map((item) => `- ${item.name}`).join("\n")}`,
              defer: true,
            })
          : await runtime.resume(resumeId, { defer: true });
      if (resumeId === undefined) {
        snapshots.capture(active.runId, localDocuments);
      } else {
        await restoreSnapshotAliases(runtime, resumeId, snapshots);
        rows.push(...(await recoveredRows(runtime, resumeId)));
      }
      runtime.observe((event) => {
        if (event.runId === active.runId && event.type === "model-requested" && rows.length === 0) {
          rows.push({
            agent: DOCUMENT_AGENT,
            label: agentLabel(DOCUMENT_AGENT),
            phase: "started",
          });
        }
        if (
          event.type === "agent-requested" &&
          event.toolName !== undefined &&
          event.runId === active.runId
        ) {
          rows.push({
            agent: DOCUMENT_AGENT,
            label: agentLabel(DOCUMENT_AGENT),
            phase: "tool",
            tool: `Delegating to ${agentLabel(event.toolName)}`,
          });
        }
        const row = liveRow(event, active.runId, names);
        if (row !== undefined) {
          rows.push(row);
          setMessages((current) => updateAssistant(current, active.runId, rows));
        }
      });
      setMessages((current) => updateAssistant(current, active.runId, rows, ""));
      active.schedule();
      const result = await active.result();
      rows.push({
        agent: DOCUMENT_AGENT,
        label: agentLabel(DOCUMENT_AGENT),
        phase: "completed",
      });
      setMessages((current) => updateAssistant(current, active.runId, rows, result.message));
      setSaved(results.list());
      setModelStatus("Local model ready");
    } catch (error) {
      const message = error instanceof Error ? error.message : "The local model is unavailable.";
      setModelStatus("Local model unavailable");
      setMessages((current) => [
        ...current,
        { id: `error-${Date.now()}`, role: "assistant", text: message, rows: [] },
      ]);
    } finally {
      setBusy(false);
      await runtime?.close();
    }
  }

  return (
    <SafeAreaView style={styles.page}>
      <KeyboardAvoidingView
        style={styles.page}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          <Text style={styles.title}>Document Assistant</Text>
          <Text style={styles.subtitle}>Running on-device</Text>
          <View style={styles.chips}>
            <Text style={styles.chip}>{modelStatus}</Text>
            <Text style={styles.chip}>
              {online === null ? "Checking network" : online ? "Online" : "Offline"}
            </Text>
          </View>
          <Text style={styles.brand}>Powered by LarkX</Text>
          {holdArmed ? (
            <Text style={styles.brand}>
              Hold armed. The run waits after the Task Agent commits.
            </Text>
          ) : null}
          {notice !== null ? <Text style={styles.error}>{notice}</Text> : null}
        </View>
        {interrupted !== null ? (
          <Pressable style={styles.banner} disabled={busy} onPress={() => void send(interrupted)}>
            <Text style={styles.bannerTitle}>Stopped on this device</Text>
            <Text style={styles.bannerBody}>
              Nothing is running until you resume {interrupted}.
            </Text>
          </Pressable>
        ) : null}
        <ScrollView style={styles.transcript} contentContainerStyle={styles.transcriptContent}>
          {messages.map((message) => (
            <View key={message.id} style={message.role === "user" ? styles.user : styles.assistant}>
              {message.rows.map((row, index) => (
                <Pressable
                  key={`${row.agent}-${row.phase}-${index}`}
                  onPress={() => setOpenRow(openRow === `${index}` ? null : `${index}`)}
                >
                  <Text style={styles.agent}>
                    {AGENT_MARK[row.agent] ?? "•"} {row.label} — {phaseLabel(row.phase, row.tool)}
                  </Text>
                  {openRow === `${index}` ? (
                    <Text style={styles.detail}>
                      {[
                        row.childRunId === undefined ? "" : `Child ${row.childRunId}`,
                        row.durationMs === undefined ? "" : `${String(row.durationMs)} ms`,
                        row.status ?? "",
                      ]
                        .filter((item) => item.length > 0)
                        .join(" · ") || "No further runtime detail"}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
              {message.documents !== undefined && message.documents.length > 0 ? (
                <Text style={styles.detail}>{message.documents.join(", ")}</Text>
              ) : null}
              {message.text.length > 0 ? <Text style={styles.body}>{message.text}</Text> : null}
            </View>
          ))}
          {saved.length > 0 ? (
            <View style={styles.assistant}>
              <Text style={styles.agent}>Saved on this device</Text>
              {saved.map((item) => (
                <Pressable
                  key={`${item.kind}-${item.id}`}
                  onPress={() => setOpenSaved(openSaved === item.id ? null : item.id)}
                >
                  <Text style={styles.detail}>
                    {item.kind} {item.id}
                  </Text>
                  {openSaved === item.id ? (
                    <Text style={styles.body}>{JSON.stringify(item.body, null, 2)}</Text>
                  ) : null}
                </Pressable>
              ))}
            </View>
          ) : null}
        </ScrollView>
        <View style={styles.composer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.attachments}
          >
            {documents.map((document) => (
              <Text key={document.name} style={styles.attachment}>
                {document.name}
              </Text>
            ))}
          </ScrollView>
          <View style={styles.actions}>
            <Pressable
              style={styles.action}
              disabled={busy}
              onPress={() => void attach(setDocuments, setNotice)}
            >
              <Text style={styles.actionText}>Attach</Text>
            </Pressable>
            <Pressable
              style={styles.action}
              disabled={busy}
              onPress={() => {
                setDocuments([MEETING_NOTES]);
                setDraft(FLAGSHIP_PROMPT);
              }}
            >
              <Text style={styles.actionText}>Example</Text>
            </Pressable>
            <Pressable
              style={styles.action}
              disabled={busy}
              onPress={() => {
                setMessages([]);
                setDocuments([]);
                setSaved([]);
                setNotice(null);
              }}
            >
              <Text style={styles.actionText}>New</Text>
            </Pressable>
            <Pressable
              style={styles.action}
              onPress={() => {
                pauseAfterAgent.current = true;
                setHoldArmed(true);
              }}
            >
              <Text style={styles.actionText}>{holdArmed ? "Hold armed" : "Hold"}</Text>
            </Pressable>
          </View>
          <View style={styles.chips}>
            {MOBILE_MODELS.map((id) => (
              <Pressable key={id} disabled={busy} onPress={() => setModelId(id)}>
                <Text style={styles.chip}>{id === modelId ? `${id} selected` : id}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            editable={!busy}
            placeholder="Ask about the attached documents"
            placeholderTextColor={palette.muted}
            style={styles.input}
            multiline
          />
          <Pressable
            style={[styles.send, busy || !modelReady ? styles.disabled : null]}
            disabled={busy || !modelReady}
            onPress={() => void send()}
          >
            <Text style={styles.sendText}>
              {busy ? "Running" : modelReady ? "Send" : "Waiting for model"}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

async function attach(
  setDocuments: (update: (current: readonly StoredDocument[]) => readonly StoredDocument[]) => void,
  setNotice: (notice: string | null) => void,
): Promise<void> {
  try {
    const picked = await DocumentPicker.getDocumentAsync({
      multiple: true,
      copyToCacheDirectory: true,
      type: ["text/plain", "text/markdown", "application/pdf", "*/*"],
    });
    if (picked.canceled) {
      return;
    }
    const next: StoredDocument[] = [];
    for (const asset of picked.assets) {
      const file = new File(asset.uri);
      if (asset.name.toLowerCase().endsWith(".pdf")) {
        const extracted = extractPdfText(await file.bytes());
        if (extracted.error !== undefined) {
          throw new Error(extracted.error);
        }
        next.push({ name: asset.name, text: extracted.text });
      } else {
        next.push({ name: asset.name, text: await file.text() });
      }
    }
    setNotice(null);
    setDocuments((current) => [...current, ...next]);
  } catch (error) {
    setNotice(
      error instanceof Error ? error.message : "The document could not be read on this device.",
    );
  }
}

function liveRow(
  event: HostEvent,
  parentId: string,
  names: Map<string, string>,
): TimelineRow | undefined {
  if (
    event.type === "agent-requested" &&
    event.childRunId !== undefined &&
    event.toolName !== undefined
  ) {
    names.set(event.childRunId, event.toolName);
    return {
      agent: event.toolName,
      label: agentLabel(event.toolName),
      phase: "started",
      childRunId: event.childRunId,
    };
  }
  if (event.type === "tool-requested" && event.toolName !== undefined) {
    const agent = event.runId === parentId ? DOCUMENT_AGENT : names.get(event.runId);
    if (agent === undefined) {
      return undefined;
    }
    return { agent, label: agentLabel(agent), phase: "tool", tool: event.toolName };
  }
  if (event.type === "tool-committed" && event.toolName === "save_checklist") {
    const agent = names.get(event.runId) ?? "task-agent";
    return { agent, label: agentLabel(agent), phase: "tool", tool: "Checklist saved" };
  }
  if (event.type === "agent-committed" && event.toolName !== undefined) {
    return {
      agent: event.toolName,
      label: agentLabel(event.toolName),
      phase:
        event.status === "FAILED"
          ? "failed"
          : event.status === "CANCELLED"
            ? "cancelled"
            : "completed",
      ...(event.status === undefined ? {} : { status: event.status }),
    };
  }
  return undefined;
}

async function recoveredRows(runtime: Runtime, runId: string): Promise<TimelineRow[]> {
  const parent = await runtime.resume(runId, { defer: true });
  const history = await parent.getHistory();
  const children = new Map<
    string,
    { type?: string; payload: { readonly [key: string]: unknown } }[]
  >();
  for (const event of history.events) {
    const payload = record(event.payload);
    const childRunId = typeof payload.childRunId === "string" ? payload.childRunId : "";
    if (event.type === "STEP_STARTED" && childRunId.length > 0 && !children.has(childRunId)) {
      const child = await runtime.resume(childRunId, { defer: true });
      const childHistory = await child.getHistory();
      children.set(
        childRunId,
        childHistory.events.map((item) => timelineEvent(item.type, record(item.payload))),
      );
    }
  }
  return timelineFromHistory(
    history.events.map((item) => timelineEvent(item.type, record(item.payload))),
    children,
  );
}

function timelineEvent(
  type: string | undefined,
  payload: { readonly [key: string]: unknown },
): { readonly type?: string; readonly payload: { readonly [key: string]: unknown } } {
  return type === undefined ? { payload } : { type, payload };
}

function updateAssistant(
  current: readonly ChatMessage[],
  id: string,
  rows: readonly TimelineRow[],
  text?: string,
): ChatMessage[] {
  const existing = current.find((message) => message.id === id);
  const next = {
    id,
    role: "assistant" as const,
    text: text ?? existing?.text ?? "",
    rows: [...rows],
  };
  return existing === undefined
    ? [...current, next]
    : current.map((message) => (message.id === id ? next : message));
}

async function restoreSnapshotAliases(
  runtime: Runtime,
  runId: string,
  snapshots: ReturnType<typeof createCallbackSnapshotStore>,
): Promise<void> {
  const run = await runtime.resume(runId, { defer: true });
  const history = await run.getHistory();
  for (const childRunId of childRunIds(history.events)) {
    snapshots.alias(childRunId, runId);
    await restoreSnapshotAliases(runtime, childRunId, snapshots);
  }
}

function decodeMessages(text: string | null): ChatMessage[] {
  if (text === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? (parsed as ChatMessage[]) : [];
  } catch {
    return [];
  }
}

function readLocalFile(name: string): string | null {
  const file = new File(Paths.document, name);
  return file.exists ? file.textSync() : null;
}

function writeSnapshotFile(name: string, text: string): void {
  if (readLocalFile(name) !== null) {
    return;
  }
  const partial = new File(Paths.document, `${name}.partial`);
  if (!partial.exists) {
    partial.create();
  }
  partial.writeSync(text);
  if (partial.textSync() !== text) {
    throw new Error(`Document snapshot ${name} was incomplete.`);
  }
  const file = new File(Paths.document, name);
  if (!file.exists) {
    file.create();
  }
  file.writeSync(partial.textSync());
}

function writeLocalFile(name: string, text: string): void {
  const file = new File(Paths.document, name);
  if (!file.exists) {
    file.create();
  }
  file.writeSync(text);
}

function record(value: unknown): { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as { readonly [key: string]: unknown })
    : {};
}

function createStyles(palette: typeof light) {
  return StyleSheet.create({
    page: { flex: 1, backgroundColor: palette.background },
    header: { paddingTop: 12, paddingHorizontal: 20, paddingBottom: 12 },
    title: { color: palette.ink, fontSize: 28, fontWeight: "700" },
    subtitle: { color: palette.accent, marginTop: 2, fontSize: 14 },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
    chip: {
      color: palette.ink,
      backgroundColor: palette.card,
      borderColor: palette.line,
      borderWidth: 1,
      borderRadius: 999,
      overflow: "hidden",
      paddingHorizontal: 10,
      paddingVertical: 4,
      fontSize: 12,
    },
    brand: { color: palette.muted, marginTop: 8, fontSize: 12 },
    error: { color: palette.danger, marginTop: 8, fontSize: 13 },
    banner: {
      marginHorizontal: 20,
      marginBottom: 8,
      backgroundColor: palette.card,
      borderRadius: 16,
      padding: 14,
    },
    bannerTitle: { color: palette.ink, fontWeight: "700" },
    bannerBody: { color: palette.muted, marginTop: 4 },
    transcript: { flex: 1 },
    transcriptContent: { padding: 20, gap: 12 },
    user: {
      alignSelf: "flex-end",
      backgroundColor: palette.user,
      borderRadius: 18,
      padding: 14,
      maxWidth: "88%",
    },
    assistant: {
      alignSelf: "flex-start",
      backgroundColor: palette.card,
      borderRadius: 18,
      padding: 14,
      maxWidth: "100%",
      gap: 6,
    },
    agent: { color: palette.ink, fontWeight: "600" },
    detail: { color: palette.muted, fontSize: 12 },
    body: { color: palette.ink, lineHeight: 21 },
    composer: { padding: 16, gap: 8 },
    attachments: { gap: 8 },
    attachment: {
      color: palette.accent,
      backgroundColor: palette.card,
      borderRadius: 999,
      overflow: "hidden",
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    actions: { flexDirection: "row", gap: 8 },
    action: {
      backgroundColor: palette.card,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    actionText: { color: palette.ink, fontSize: 13 },
    input: {
      color: palette.ink,
      backgroundColor: palette.card,
      borderRadius: 16,
      minHeight: 48,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    send: {
      backgroundColor: palette.accent,
      borderRadius: 16,
      alignItems: "center",
      paddingVertical: 12,
    },
    sendText: { color: palette.background, fontWeight: "700" },
    disabled: { opacity: 0.6 },
  });
}
