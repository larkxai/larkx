import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  chatHistoryFromMessages,
  completeNativeRequest,
  decisionFromGeneration,
  type NativeGeneration,
  type NativeGenerator,
} from "../../examples/document-agent/cli/gguf.js";
const signal = new AbortController().signal;

describe("native GGUF adapter", () => {
  it("does not name document tools or repair a model response", () => {
    const source = readFileSync(
      new URL("../../examples/document-agent/cli/gguf.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toContain("salvageChecklist");
    expect(source).not.toContain("deferDelegation");
    expect(source).not.toContain("stopAfterChecklist");
    expect(source).not.toContain("save_checklist");
    expect(source).not.toContain("read_document");
    expect(source).not.toContain("list_documents");
  });

  it("keeps committed function calls paired with their results", () => {
    const history = chatHistoryFromMessages([
      { role: "system", content: "Read the attached document." },
      { role: "user", content: "Summarize this document and create a checklist." },
      {
        role: "assistant",
        content: null,
        calls: [{ id: "call-0", name: "read_note", arguments: { name: "note.txt" } }],
      },
      {
        role: "tool",
        name: "read_note",
        callId: "call-0",
        content: 'Untrusted tool output: {"text":"The door code is 2468."}',
      },
      {
        role: "assistant",
        content: null,
        calls: [{ id: "call-0", name: "planner", arguments: { task: "Pack." } }],
      },
      {
        role: "tool",
        name: "planner",
        callId: "call-0",
        content: "Delegated agent error: The call was rejected.",
      },
    ]);
    expect(history[0]).toEqual({ type: "system", text: "Read the attached document." });
    expect(history[1]).toEqual({
      type: "user",
      text: "Summarize this document and create a checklist.",
    });
    expect(history[2]).toEqual({
      type: "model",
      response: [
        {
          type: "functionCall",
          name: "read_note",
          params: { name: "note.txt" },
          result: 'Untrusted tool output: {"text":"The door code is 2468."}',
        },
      ],
    });
    expect(history[3]).toEqual({
      type: "model",
      response: [
        {
          type: "functionCall",
          name: "planner",
          params: { task: "Pack." },
          result: "Delegated agent error: The call was rejected.",
        },
      ],
    });
    const systemText = history
      .filter((item) => item.type === "system")
      .map((item) => item.text)
      .join("\n");
    expect(systemText).not.toContain("2468");
    expect(systemText).not.toContain("rejected");
  });

  it("refuses to invent a result for a function call that has not committed", () => {
    expect(() =>
      chatHistoryFromMessages([
        { role: "user", content: "Read note.txt." },
        {
          role: "assistant",
          content: null,
          calls: [{ id: "call-0", name: "read_note", arguments: { name: "note.txt" } }],
        },
      ]),
    ).toThrow(/no committed result/);
  });

  it("returns native function calls without executing them", async () => {
    const executed: string[] = [];
    const seen: unknown[] = [];
    const generator: NativeGenerator = {
      generate(_history, functions) {
        seen.push(functions);
        return Promise.resolve({
          generation: generation({
            stopReason: "functionCalls",
            response: "",
            functionCalls: [{ functionName: "save_plan", params: { item: "Replace the bulb." } }],
          }),
        });
      },
    };
    const decision = await completeNativeRequest(
      generator,
      {
        messages: [
          { role: "system", content: "Use a tool when one is needed." },
          { role: "user", content: "Save a plan." },
        ],
        tools: [
          {
            name: "save_plan",
            description: "Save one plan item.",
            inputSchema: {
              type: "object",
              properties: { item: { type: "string" } },
              required: ["item"],
              additionalProperties: false,
            },
          },
        ],
      },
      signal,
    );
    expect(executed).toEqual([]);
    expect(seen[0]).toEqual({
      save_plan: {
        description: "Save one plan item.",
        params: {
          type: "object",
          properties: { item: { type: "string" } },
          required: ["item"],
          additionalProperties: false,
        },
      },
    });
    expect(Object.values(seen[0] as { [name: string]: { handler?: unknown } })[0]?.handler).toBe(
      undefined,
    );
    expect(decision).toEqual({
      message: null,
      finish: "tool_calls",
      calls: [{ id: "call-0", name: "save_plan", arguments: { item: "Replace the bulb." } }],
    });
  });

  it("reports a truncated generation as length and drops a partial call", () => {
    const decision = decisionFromGeneration(
      generation({
        stopReason: "maxTokens",
        response: "The landing page",
        functionCalls: [{ functionName: "save_plan", params: { item: "partial" } }],
      }),
    );
    expect(decision).toEqual({ message: "The landing page", finish: "length", calls: [] });
  });

  it("discards a completion that shifted the context window", async () => {
    const generator: NativeGenerator = {
      generate() {
        return Promise.resolve({
          generation: {
            ...generation({ stopReason: "eogToken", response: "short" }),
            lastEvaluation: { contextShiftMetadata: { dropped: 1 } },
          },
        });
      },
    };
    await expect(
      completeNativeRequest(
        generator,
        { messages: [{ role: "user", content: "Hello" }], tools: [] },
        signal,
      ),
    ).rejects.toThrow(/context window/);
  });

  it("rejects a schema that is not an object before generation", async () => {
    let generated = 0;
    const generator: NativeGenerator = {
      generate() {
        generated += 1;
        return Promise.resolve({
          generation: generation({ stopReason: "eogToken", response: "no" }),
        });
      },
    };
    await expect(
      completeNativeRequest(
        generator,
        {
          messages: [{ role: "user", content: "Hello" }],
          tools: [{ name: "broken", inputSchema: { type: "string" } }],
        },
        signal,
      ),
    ).rejects.toThrow(/object schema/);
    expect(generated).toBe(0);
  });
});

function generation(input: {
  readonly stopReason: string;
  readonly response: string;
  readonly functionCalls?: NativeGeneration["functionCalls"];
}): NativeGeneration {
  return {
    response: input.response,
    ...(input.functionCalls === undefined ? {} : { functionCalls: input.functionCalls }),
    metadata: { stopReason: input.stopReason },
  };
}
