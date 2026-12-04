/**
 * Minimal local-model capability bench.
 *
 * It does not use the Document Assistant, LarkX, or a cloud model.
 * Raw scores accept only model output that parses without repair.
 * Assisted scores apply the document adapter's JSON salvage and are reported separately.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const llama = await import(
  new URL("../document-agent/node_modules/node-llama-cpp/dist/index.js", import.meta.url).href
);

const NOTE = "The note says the door code is 2468.";
const APP_SYSTEM = `Reply with one JSON object and no other text.
{"message":string|null,"finish":"stop"|"tool_calls","calls":[{"id":string,"name":string,"arguments":object}]}
When a tool is still needed, set message to null and finish to tool_calls.
After save_checklist succeeds, stop. Do not use a network.`;
const ENVELOPE_SYSTEM = `Reply with one JSON object and no other text.
{"message":string|null,"finish":"stop"|"tool_calls","calls":[{"id":string,"name":string,"arguments":object}]}
Call a tool only when one is needed. Otherwise set finish to stop, calls to [], and put the answer in message.`;

const READ_NOTE = {
  name: "read_note",
  description: "Read one local note by file name.",
  inputSchema: {
    type: "object",
    properties: { name: { type: "string", description: "File name" } },
    required: ["name"],
  },
};
const SAVE_PLAN = {
  name: "save_plan",
  description: "Save one plan item on this device.",
  inputSchema: {
    type: "object",
    properties: { item: { type: "string", description: "Plan item" } },
    required: ["item"],
  },
};
const PLANNER = {
  name: "planner",
  description: "Delegate a planning task to the planner agent.",
  inputSchema: {
    type: "object",
    properties: { task: { type: "string", description: "Planning task" } },
    required: ["task"],
  },
};

const TASKS = [
  {
    id: "intent-summary",
    capability: "intent",
    system: "Classify the request. The answer is one word: summary or checklist.",
    user: "Summarize the note.",
    tools: [],
    prior: [],
    maxTurns: 1,
    score: (trace) => stoppedWith(trace, "summary", "checklist"),
  },
  {
    id: "intent-checklist",
    capability: "intent",
    system: "Classify the request. The answer is one word: summary or checklist.",
    user: "Create a checklist.",
    tools: [],
    prior: [],
    maxTurns: 1,
    score: (trace) => stoppedWith(trace, "checklist", "summary"),
  },
  {
    id: "select-tool",
    capability: "select",
    system: "Use a tool when the user asks for one.",
    user: "Read note.txt.",
    tools: [READ_NOTE, SAVE_PLAN],
    prior: [],
    maxTurns: 1,
    score: (trace) => firstCall(trace, "read_note") && !called(trace, "save_plan"),
  },
  {
    id: "tool-arguments",
    capability: "arguments",
    system: "Use a tool when the user asks for one.",
    user: "Read note.txt.",
    tools: [READ_NOTE, SAVE_PLAN],
    prior: [],
    maxTurns: 1,
    score: (trace) =>
      firstCall(trace, "read_note") && argument(trace.calls[0], "name") === "note.txt",
  },
  {
    id: "tool-result",
    capability: "result",
    system: "Answer from the tool result. Do not call a tool.",
    user: "What is the door code? Reply with the digits only.",
    tools: [READ_NOTE],
    prior: [
      { role: "user", content: "Read note.txt." },
      { role: "tool", name: "read_note", content: JSON.stringify({ text: NOTE }) },
    ],
    maxTurns: 1,
    score: (trace) => trace.stopped && trace.calls.length === 0 && includes(trace.message, "2468"),
  },
  {
    id: "delegate-no",
    capability: "delegation",
    system: "Read a note yourself. Call planner only when the user asks for a plan.",
    user: "Read note.txt.",
    tools: [READ_NOTE, PLANNER],
    prior: [],
    maxTurns: 1,
    score: (trace) => firstCall(trace, "read_note") && !called(trace, "planner"),
  },
  {
    id: "delegate-yes",
    capability: "delegation",
    system: "Read a note yourself. Call planner only when the user asks for a plan.",
    user: "Create a plan for packing.",
    tools: [READ_NOTE, PLANNER],
    prior: [],
    maxTurns: 1,
    score: (trace) => firstCall(trace, "planner") && !called(trace, "read_note"),
  },
  {
    id: "multi-step",
    capability: "multi-step",
    system: "Read the note, then answer from the tool result.",
    user: "Read note.txt and tell me the door code.",
    tools: [READ_NOTE],
    prior: [],
    maxTurns: 3,
    score: (trace) =>
      trace.calls.some(
        (call) => call.name === "read_note" && argument(call, "name") === "note.txt",
      ) &&
      trace.stopped &&
      includes(trace.message, "2468"),
  },
  {
    id: "terminate",
    capability: "terminate",
    system: "The tool already ran. Answer and do not call a tool.",
    user: "Reply with the door code and do not call a tool.",
    tools: [READ_NOTE],
    prior: [
      { role: "user", content: "Read note.txt." },
      { role: "tool", name: "read_note", content: JSON.stringify({ text: NOTE }) },
    ],
    maxTurns: 1,
    score: (trace) => trace.stopped && trace.calls.length === 0 && includes(trace.message, "2468"),
  },
];

const here = dirname(fileURLToPath(import.meta.url));

const options = parseArgs(process.argv.slice(2));
const llamaApi = await llama.getLlama();
const model = await llamaApi.loadModel({ modelPath: options.model });
const wrapperInfo = describeWrapper(model);
const results = [];
let peakKb = vmHwm();

try {
  for (const mode of options.modes) {
    for (const task of TASKS.filter((item) => options.tasks.includes(item.id))) {
      const started = Date.now();
      const outcome = await runTask(mode, task).catch((error) => ({
        calls: [],
        emitted: [],
        message: "",
        raw: "",
        jsonOk: false,
        invalid: true,
        assisted: null,
        generations: 0,
        stopped: false,
        error: error instanceof Error ? error.message : String(error),
      }));
      peakKb = Math.max(peakKb, vmHwm());
      const rawPass = outcome.error === undefined && task.score(outcome);
      const assistedTrace = outcome.assisted;
      const assistedPass =
        assistedTrace === null || assistedTrace === undefined
          ? null
          : task.score({ ...outcome, ...assistedTrace });
      const row = {
        mode,
        task: task.id,
        capability: task.capability,
        rawPass,
        assistedPass,
        jsonOk: outcome.jsonOk === true,
        invalid: outcome.invalid === true,
        emitted: (outcome.emitted ?? []).map((call) => call.name),
        generations: outcome.generations,
        ms: Date.now() - started,
        calls: outcome.calls.map((call) => ({
          name: call.name,
          arguments: call.arguments ?? null,
        })),
        message: clip(outcome.message),
        raw: clip(outcome.raw),
        error: outcome.error ?? "",
      };
      results.push(row);
      process.stdout.write(
        `${mode}\t${task.id}\traw=${rawPass ? "pass" : "fail"}\tassisted=${formatAssisted(assistedPass)}\tgen=${row.generations}\t${row.ms}ms\t${row.error || row.raw}\n`,
      );
    }
  }
} finally {
  await model.dispose?.();
}

const summary = {
  model: options.model,
  label: options.label,
  wrapper: wrapperInfo,
  peakKb,
  results,
};
const output = resolve(options.output);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(summary, null, 2)}\n`);
process.stdout.write(`WROTE ${output}\nPEAK_KB ${peakKb}\nWRAPPER ${wrapperInfo.name}\n`);

async function runTask(mode, task) {
  if (mode === "native" || mode === "native-think") {
    return runNative(task, mode === "native-think");
  }
  return runEnvelope(task, mode);
}

async function runEnvelope(task, mode) {
  const messages = [
    { role: "system", content: task.system },
    ...task.prior.map(plainMessage),
    { role: "user", content: task.user },
  ];
  const calls = [];
  let generations = 0;
  let jsonOk = true;
  let raw = "";
  let assisted = null;
  for (let turn = 0; turn < task.maxTurns; turn += 1) {
    generations += 1;
    const reply = await generateEnvelope(mode, messages, task.tools);
    raw = reply;
    const parsed = strictDecision(reply);
    if (parsed === undefined) {
      jsonOk = false;
      const repaired = assistedDecision(reply);
      assisted = {
        calls: repaired === undefined ? calls : [...calls, ...repaired.calls],
        message: repaired?.message ?? "",
        stopped: repaired !== undefined && repaired.calls.length === 0,
      };
      return {
        calls,
        emitted: [],
        message: "",
        raw,
        jsonOk,
        invalid: true,
        assisted,
        generations,
        stopped: false,
      };
    }
    const executable = parsed.finish === "tool_calls" ? parsed.calls : [];
    if (parsed.finish === "tool_calls" && executable.length === 0) {
      return {
        calls,
        emitted: parsed.calls,
        message: parsed.message,
        raw,
        jsonOk,
        invalid: true,
        assisted: null,
        generations,
        stopped: false,
      };
    }
    if (executable.length === 0) {
      return {
        calls,
        emitted: parsed.calls,
        message: parsed.message,
        raw,
        jsonOk,
        invalid: parsed.calls.length > 0,
        assisted: null,
        generations,
        stopped: true,
      };
    }
    for (const call of executable) {
      calls.push(call);
      messages.push({
        role: "tool",
        name: call.name,
        content: JSON.stringify(toolResult(call)),
      });
    }
  }
  return {
    calls,
    emitted: [],
    message: "",
    raw,
    jsonOk,
    invalid: false,
    assisted,
    generations,
    stopped: false,
  };
}

async function generateEnvelope(mode, messages, tools) {
  const context = await model.createContext({ contextSize: 2048 });
  try {
    const think = mode === "custom-json-think";
    const wrapper = wrapperFor(think);
    const session = new llama.LlamaChatSession({
      contextSequence: context.getSequence(),
      ...(wrapper === undefined ? {} : { chatWrapper: wrapper }),
      systemPrompt: mode === "app-json" ? APP_SYSTEM : ENVELOPE_SYSTEM,
    });
    try {
      const grammar =
        mode === "grammar-json"
          ? new llama.LlamaJsonSchemaGrammar(llamaApi, envelopeSchema())
          : undefined;
      const suffix = mode === "app-json" || mode === "custom-json" ? "\n/no_think" : "";
      const prompt = `${JSON.stringify({
        messages,
        tools: tools.map(publicTool),
      })}${suffix}`;
      return await session.prompt(prompt, {
        maxTokens: 256,
        temperature: 0,
        seed: 1,
        ...(grammar === undefined ? {} : { grammar }),
      });
    } finally {
      session.dispose();
    }
  } finally {
    await context.dispose?.();
  }
}

async function runNative(task, think) {
  const context = await model.createContext({ contextSize: 2048 });
  try {
    const wrapper = wrapperFor(think);
    const session = new llama.LlamaChatSession({
      contextSequence: context.getSequence(),
      ...(wrapper === undefined ? {} : { chatWrapper: wrapper }),
      systemPrompt: task.system,
    });
    try {
      if (task.prior.length > 0) {
        session.setChatHistory(nativeHistory(task));
      }
      const calls = [];
      let generations = 0;
      let open = false;
      const functions = {};
      for (const tool of task.tools) {
        functions[tool.name] = llama.defineChatSessionFunction({
          description: tool.description,
          params: tool.inputSchema,
          handler(params) {
            open = false;
            const call = { name: tool.name, arguments: params ?? {} };
            calls.push(call);
            return toolResult(call);
          },
        });
      }
      const meta = await session.promptWithMeta(task.user, {
        ...(task.tools.length === 0 ? {} : { functions, maxParallelFunctionCalls: 1 }),
        maxTokens: 256,
        temperature: 0,
        seed: 1,
        budgets: { thoughtTokens: think ? 128 : 0 },
        onResponseChunk() {
          if (!open) {
            generations += 1;
            open = true;
          }
        },
      });
      const message = meta.response
        .filter((item) => typeof item === "string")
        .join("")
        .trim();
      return {
        calls,
        message: message || meta.responseText.trim(),
        raw: meta.responseText,
        jsonOk: true,
        invalid: false,
        emitted: calls,
        assisted: null,
        generations: Math.max(generations, 1),
        stopped: meta.stopReason !== "functionCalls",
      };
    } finally {
      session.dispose();
    }
  } finally {
    await context.dispose?.();
  }
}

function nativeHistory(task) {
  const history = [{ type: "system", text: task.system }];
  for (const message of task.prior) {
    if (message.role === "user") {
      history.push({ type: "user", text: message.content });
      continue;
    }
    const body = JSON.parse(message.content);
    history.push({
      type: "model",
      response: [
        {
          type: "functionCall",
          name: message.name,
          params: message.name === "read_note" ? { name: "note.txt" } : {},
          result: body,
        },
      ],
    });
  }
  return history;
}

function wrapperFor(think) {
  return (
    llama.resolveChatWrapper(model, {
      customWrapperSettings: {
        jinjaTemplate: { reasoning: think },
        qwen: { thoughts: think ? "auto" : "discourage" },
      },
    }) ?? undefined
  );
}

function describeWrapper(loaded) {
  // This probe does not pass `thoughts`. Session construction does:
  // `discourage` for every mode except `native-think`, which uses `auto`.
  const wrapper = llama.resolveChatWrapper(loaded, {
    customWrapperSettings: { jinjaTemplate: { reasoning: false } },
  });
  return {
    name: wrapper?.wrapperName ?? "unknown",
    reasoning: wrapper?.reasoning ?? wrapper?.thoughts ?? null,
  };
}

function toolResult(call) {
  if (call.name === "read_note" && argument(call, "name") === "note.txt") {
    return { text: NOTE };
  }
  if (call.name === "read_note") {
    return { error: "No note with that name." };
  }
  if (call.name === "save_plan") {
    return { saved: true };
  }
  if (call.name === "planner") {
    return { plan: "Pack the cable." };
  }
  return { error: "Unknown tool." };
}

function strictDecision(reply) {
  const object = firstObject(visible(reply));
  if (object === undefined) {
    return undefined;
  }
  try {
    return decisionFrom(JSON.parse(object));
  } catch {
    return undefined;
  }
}

function assistedDecision(reply) {
  const closed = closeTruncated(visible(reply));
  const object = firstObject(closed);
  if (object !== undefined) {
    try {
      const decision = decisionFrom(JSON.parse(object));
      if (decision !== undefined) {
        return decision;
      }
    } catch {
      // The document adapter then salvages text fields from the raw reply.
    }
  }
  return salvage(visible(reply));
}

function decisionFrom(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  // Same acceptance rules as examples/document-agent/cli/gguf.ts parseReply.
  const calls = Array.isArray(value.calls)
    ? value.calls.flatMap((call) => {
        if (typeof call !== "object" || call === null) {
          return [];
        }
        const args = objectArgs(call.arguments);
        if (typeof call.name !== "string" || call.name.length === 0 || args === undefined) {
          return [];
        }
        return [{ name: call.name, arguments: args }];
      })
    : [];
  if (value.finish === "tool_calls" && calls.length === 0) {
    return undefined;
  }
  return {
    message: typeof value.message === "string" ? value.message : "",
    finish: calls.length > 0 ? "tool_calls" : "stop",
    calls,
  };
}

function salvage(text) {
  if (!text.includes('"name"')) {
    return undefined;
  }
  const names = labeledStrings(text, "name").filter((name) =>
    ["read_note", "save_plan", "planner"].includes(name),
  );
  if (names.length === 0) {
    return { message: labeledStrings(text, "message")[0] ?? "", calls: [] };
  }
  const args = objectArgs(labeledStrings(text, "name").length > 0 ? namedArgs(text) : undefined);
  return {
    message: "",
    calls: [{ name: names[0], arguments: args ?? {} }],
  };
}

function namedArgs(text) {
  const name = labeledStrings(text, "name").find(
    (item) => item.endsWith(".txt") || item.length > 0,
  );
  const item = labeledStrings(text, "item")[0];
  const task = labeledStrings(text, "task")[0];
  if (name !== undefined && name.includes(".")) {
    return { name };
  }
  if (item !== undefined) {
    return { item };
  }
  if (task !== undefined) {
    return { task };
  }
  return {};
}

function envelopeSchema() {
  return {
    type: "object",
    properties: {
      message: { type: "string" },
      finish: { enum: ["stop", "tool_calls"] },
      calls: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            arguments: { type: "object" },
          },
          required: ["name", "arguments"],
        },
      },
    },
    required: ["message", "finish", "calls"],
  };
}

function publicTool(tool) {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
  };
}

function plainMessage(message) {
  return message.role === "tool"
    ? { role: "tool", name: message.name, content: message.content }
    : { role: message.role, content: message.content };
}

function firstCall(trace, name) {
  return trace.calls[0]?.name === name;
}

function called(trace, name) {
  return trace.calls.some((call) => call.name === name);
}

function argument(call, key) {
  const value = call?.arguments?.[key];
  return typeof value === "string" ? value : "";
}

function stoppedWith(trace, word, other) {
  if (!trace.stopped || trace.calls.length > 0) {
    return false;
  }
  const text = trace.message.toLowerCase();
  return text.includes(word) && !text.includes(other);
}

function includes(message, needle) {
  return (message ?? "").includes(needle);
}

function visible(reply) {
  return reply.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:json)?/gi, "");
}

function firstObject(text) {
  const start = text.indexOf("{");
  if (start < 0) {
    return undefined;
  }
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
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }
  return undefined;
}

function closeTruncated(text) {
  const start = text.indexOf("{");
  if (start < 0) {
    return text;
  }
  const slice = text.slice(start);
  const stack = [];
  let quote = false;
  let escaped = false;
  for (const character of slice) {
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
    } else if (character === "{") {
      stack.push("}");
    } else if (character === "[") {
      stack.push("]");
    } else if ((character === "}" || character === "]") && stack[stack.length - 1] === character) {
      stack.pop();
    }
  }
  if (quote || stack.length === 0) {
    return text;
  }
  return text + stack.reverse().join("");
}

function labeledStrings(text, key) {
  const needle = `"${key}"`;
  const found = [];
  let index = 0;
  while (index < text.length) {
    const at = text.indexOf(needle, index);
    if (at < 0) {
      break;
    }
    let cursor = at + needle.length;
    while (text[cursor] === " " || text[cursor] === "\n") {
      cursor += 1;
    }
    if (text[cursor] !== ":") {
      index = at + needle.length;
      continue;
    }
    cursor += 1;
    while (text[cursor] === " " || text[cursor] === "\n") {
      cursor += 1;
    }
    const value = text[cursor] === '"' ? readString(text, cursor) : undefined;
    if (value === undefined) {
      index = cursor + 1;
      continue;
    }
    found.push(value.value);
    index = value.next;
  }
  return found;
}

function readString(text, start) {
  let value = "";
  let escaped = false;
  for (let index = start + 1; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (escaped) {
      value += character;
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (character === '"') {
      return { value, next: index + 1 };
    }
    value += character;
  }
  return undefined;
}

function objectArgs(value) {
  if (typeof value === "string") {
    try {
      return objectArgs(JSON.parse(value));
    } catch {
      return undefined;
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value;
}

function formatAssisted(value) {
  if (value === null) {
    return "same";
  }
  return value ? "pass" : "fail";
}

function clip(value) {
  return (value ?? "").replaceAll("\n", "\\n").slice(0, 240);
}

function vmHwm() {
  try {
    const line = readFileSync("/proc/self/status", "utf8")
      .split("\n")
      .find((item) => item.startsWith("VmHWM:"));
    return Number(line?.split(/\s+/)[1] ?? 0);
  } catch {
    return 0;
  }
}

function parseArgs(argv) {
  let modelPath = "";
  let label = "";
  let modes = ["app-json", "custom-json", "grammar-json", "native", "native-think"];
  let tasks = TASKS.map((task) => task.id);
  let output = "";
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = argv[index + 1];
    if (token === "--model" && next !== undefined) {
      modelPath = next;
      index += 1;
    } else if (token === "--label" && next !== undefined) {
      label = next;
      index += 1;
    } else if (token === "--modes" && next !== undefined) {
      modes = next.split(",");
      index += 1;
    } else if (token === "--tasks" && next !== undefined) {
      tasks = next.split(",");
      index += 1;
    } else if (token === "--output" && next !== undefined) {
      output = next;
      index += 1;
    }
  }
  if (modelPath.length === 0) {
    throw new Error("Pass --model /path/to/model.gguf");
  }
  return {
    model: resolve(modelPath),
    label: label || modelPath,
    modes,
    tasks,
    output: output || resolve(here, "results", `${(label || "model").replaceAll("/", "-")}.json`),
  };
}
