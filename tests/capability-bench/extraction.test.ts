import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { runCase } from "../../examples/capability-bench/extraction/agents.mjs";
import {
  copyChecklist,
  createPolicyModel,
  exactJson,
  runPolicy,
} from "../../examples/capability-bench/extraction/policies.mjs";
import {
  amountFindings,
  coreComplete,
  scoreAnswer,
  scoreJsonAnswer,
  scoreLines,
  scoreTasks,
} from "../../examples/capability-bench/extraction/scoring.mjs";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("extraction scores", () => {
  it("matches a normalized amount and penalizes a decoy", () => {
    const scored = scoreAnswer(
      { expect: "1850", absent: false, decoys: ["210"] },
      "The monthly rent is $1,850.",
    );
    expect(scored.f1).toBe(1);
    const mixed = scoreAnswer(
      { expect: "Alex", absent: false, decoys: ["Sarah", "Mark"] },
      "Alex and Sarah",
    );
    expect(mixed.recall).toBe(1);
    expect(mixed.precision).toBe(0.5);
  });

  it("does not treat an invented person as an absent answer", () => {
    const scored = scoreAnswer(
      { expect: "", absent: true, decoys: ["Alex"] },
      "Alex should do it.",
    );
    expect(scored.f1).toBe(0);
  });

  it("scores parsed JSON and does not close a truncated object", () => {
    const parsed = scoreJsonAnswer(
      { expect: "Alex", absent: false, decoys: [] },
      '{"answer":"Alex"}',
    );
    expect(parsed.schemaValid).toBe(true);
    expect(parsed.f1).toBe(1);
    const broken = scoreJsonAnswer(
      { expect: "Alex", absent: false, decoys: [] },
      '{"answer":"Alex"',
    );
    expect(broken.schemaValid).toBe(false);
    expect(broken.f1).toBe(0);
    expect(broken.proseHit).toBe(true);
  });

  it("treats an empty JSON answer as the requested absent fact", () => {
    const scored = scoreJsonAnswer({ expect: "", absent: true, decoys: ["Alex"] }, '{"answer":""}');
    expect(scored.f1).toBe(1);
    expect(scored.schemaValid).toBe(true);
  });

  it("scores copied lines and does not reward items when none exist", () => {
    expect(
      scoreLines(
        ["Sam should send the itinerary by March 1."],
        ["Sam should send the itinerary by March 1."],
      ).f1,
    ).toBe(1);
    const invented = scoreLines([], ["Alex should update the landing page by December 7."]);
    expect(invented.f1).toBe(0);
    expect(invented.fp).toBe(1);
  });

  it("does not treat a numeric continuation or a short fragment as the expected fact", () => {
    expect(
      scoreAnswer({ expect: "1850", absent: false, decoys: [] }, "The rent is 18500.").f1,
    ).toBe(0);
    expect(
      scoreAnswer(
        { expect: "December 7", absent: false, decoys: [] },
        "The deadline is December 17.",
      ).f1,
    ).toBe(0);
    expect(
      scoreAnswer({ expect: "December 7", absent: false, decoys: [] }, "Due by December 7.").f1,
    ).toBe(1);
    const continued = scoreTasks(
      [
        {
          person: "Mia",
          action: "Order badges",
          deadline: "August 1",
          amount: "86",
          line: "Mia should order badges by August 1.",
        },
      ],
      [{ person: "Mia", action: "Order badges", deadline: "August 10", amount: "860" }],
    );
    expect(continued.tp).toBe(0);
    const embedded = scoreTasks(
      [
        {
          person: "Casey",
          action: "Pay invoice 441",
          deadline: "April 18",
          amount: "86",
          line: "Casey should pay invoice 441.",
        },
      ],
      [{ person: "Casey", action: "Pay invoice 441", deadline: "April 18", amount: "186" }],
    );
    expect(embedded.tp).toBe(0);
    const fragment = scoreTasks(
      [
        {
          person: "Alex",
          action: "Update the landing page",
          deadline: "December 7",
          amount: "",
          line: "Alex should update the landing page by December 7.",
        },
      ],
      [{ person: "Alex", action: "update", deadline: "December 7", amount: "" }],
    );
    expect(fragment.tp).toBe(0);
    const extended = scoreTasks(
      [
        {
          person: "Sam",
          action: "Send the itinerary",
          deadline: "March 1",
          amount: "",
          line: "Sam should send the itinerary by March 1.",
        },
      ],
      [
        {
          person: "Sam",
          action: "send the itinerary by March 1",
          deadline: "by March 1",
          amount: "",
        },
      ],
    );
    expect(extended.tp).toBe(1);
    expect(
      scoreLines(
        ["Alex should update the landing page by December 7."],
        ["Alex should update the landing page by December 17."],
      ).f1,
    ).toBe(0);
  });

  it("rejects an invented deadline on an otherwise matching task", () => {
    const scored = scoreTasks(
      [
        {
          person: "Lee",
          action: "Update the wiki",
          deadline: "",
          amount: "",
          line: "Lee should update the wiki.",
        },
      ],
      [{ person: "Lee", action: "Update the wiki", deadline: "December 7", amount: "" }],
    );
    expect(scored.tp).toBe(0);
    expect(scored.incorrect).toBeGreaterThan(0);
  });
});

describe("agent transfer harness", () => {
  it("gives the child only the transferred text and lets LarkX save it", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-transfer-"));
    directories.push(directory);
    const seen: string[] = [];
    const result = await runCase({
      architecture: "b",
      fixtureId: "austin-trip",
      database: join(directory, "run.sqlite"),
      model: scripted(seen),
    });
    expect(result.status).toBe("COMPLETED");
    expect(result.childId).not.toBeNull();
    expect(result.saves).toBe(1);
    expect(result.child.f1).toBe(1);
    expect(result.parent.transfer).toBe(1);
    const childTurn = seen.find((text) => text === "Sam should send the itinerary by March 1.");
    expect(childTurn).toBeDefined();
    expect(seen.some((text) => text.includes("The hotel is $210 per night"))).toBe(true);
  });

  it("keeps the parent transfer when the child save fails", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-transfer-fail-"));
    directories.push(directory);
    const seen: string[] = [];
    const result = await runCase({
      architecture: "b",
      fixtureId: "austin-trip",
      database: join(directory, "run.sqlite"),
      failSave: true,
      model: scripted(seen),
    });
    expect(result.saves).toBe(1);
    expect(result.child.f1).toBe(0);
    expect(seen.some((text) => text === "Sam should send the itinerary by March 1.")).toBe(true);
    expect(result.parent.transfer).toBe(1);
  });
});

describe("completion policies", () => {
  const task = {
    person: "Sam",
    action: "Send the itinerary",
    deadline: "March 1",
    amount: "",
  };

  it("keeps an omitted amount and rejects an invented one", () => {
    const omitted = copyChecklist(
      { tasks: [{ person: "Sam", action: "Send the itinerary", deadline: "March 1" }] },
      true,
    );
    expect(omitted?.tasks[0]).not.toHaveProperty("amount");
    expect(
      copyChecklist(
        { tasks: [{ person: "Sam", action: "Send the itinerary", deadline: "March 1" }] },
        false,
      ),
    ).toBeNull();
    expect(exactJson('prefix {"tasks":[]}')).toBeUndefined();
    expect(exactJson('<tool>{"tasks":[]}</tool>')).toBeUndefined();
    expect(exactJson('```json\n{"tasks":[]}\n```')).toEqual({ tasks: [] });
    const invented = amountFindings(
      [{ person: "Sam", action: "Send the itinerary", deadline: "March 1", amount: "" }],
      [{ person: "Sam", action: "Send the itinerary", deadline: "March 1", amount: "1" }],
    );
    expect(invented.invented).toBe(1);
    expect(
      scoreTasks(
        [
          {
            person: "Sam",
            action: "Send the itinerary",
            deadline: "March 1",
            amount: "",
            line: "",
          },
        ],
        [{ person: "Sam", action: "Send the itinerary", deadline: "March 1" }],
      ).f1,
    ).toBe(1);
    expect(
      coreComplete(
        [{ person: "Sam", action: "Send the itinerary", deadline: "March 1", amount: "" }],
        [{ person: "Sam", action: "Send the itinerary", deadline: "March 1", amount: "1" }],
      ),
    ).toBe(true);
  });

  it("stops after a committed terminal save and does not call the model again", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-policy-b-"));
    directories.push(directory);
    let calls = 0;
    const model = createPolicyModel({
      policy: "terminal",
      optionalAmount: false,
      async complete() {
        calls += 1;
        if (calls > 1) {
          return toolCall("commit_checklist", [
            { person: "Alex", action: "Invented", deadline: "December 7", amount: "1" },
          ]);
        }
        return toolCall("commit_checklist", [task]);
      },
    });
    const result = await runPolicy({
      model,
      policy: "terminal",
      fixtureId: "austin-trip",
      database: join(directory, "run.sqlite"),
    });
    expect(result.status).toBe("COMPLETED");
    expect(calls).toBe(1);
    expect(result.generations).toBe(1);
    expect(result.saves).toBe(1);
    expect(result.terminalStops).toBe(1);
    expect(result.overwrites).toBe(0);
    expect(result.strict.final).toBe(1);
    expect(result.core.final).toBe(true);
  });

  it("lets the autonomous model overwrite a correct save", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-policy-a-"));
    directories.push(directory);
    let calls = 0;
    const model = createPolicyModel({
      policy: "autonomous",
      async complete() {
        calls += 1;
        if (calls === 1) {
          return toolCall("save_checklist", [task]);
        }
        if (calls === 2) {
          return toolCall("save_checklist", [
            { person: "Alex", action: "Invented", deadline: "December 7", amount: "1" },
          ]);
        }
        return { message: "done", finish: "stop" as const, calls: [] };
      },
    });
    const result = await runPolicy({
      model,
      policy: "autonomous",
      fixtureId: "austin-trip",
      database: join(directory, "run.sqlite"),
    });
    expect(calls).toBe(3);
    expect(result.saves).toBe(2);
    expect(result.overwrites).toBe(1);
    expect(result.unnecessary).toBe(2);
    expect(result.strict.first).toBe(1);
    expect(result.strict.best).toBe(1);
    expect(result.strict.final).toBe(0);
    expect(result.terminalStops).toBe(0);
  });

  it("does not execute prose or a tool envelope", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-policy-c-"));
    directories.push(directory);
    const prose = await runPolicy({
      model: createPolicyModel({
        policy: "structured",
        generateText: async () => ({
          response: 'Here is {"tasks":[]}',
          inputTokens: 1,
          outputTokens: 1,
        }),
      }),
      policy: "structured",
      fixtureId: "austin-trip",
      database: join(directory, "prose.sqlite"),
    });
    expect(prose.saves).toBe(0);
    expect(prose.rejectedOutputs).toBe(1);
    expect(prose.status).toBe("COMPLETED");
    const envelope = await runPolicy({
      model: createPolicyModel({
        policy: "structured",
        generateText: async () => ({
          response: '<tool>{"name":"save_checklist","arguments":{"tasks":[]}}</tool>',
          inputTokens: 1,
          outputTokens: 1,
        }),
      }),
      policy: "structured",
      fixtureId: "austin-trip",
      database: join(directory, "envelope.sqlite"),
    });
    expect(envelope.saves).toBe(0);
    expect(envelope.rejectedOutputs).toBe(1);
  });

  it("executes only a validated JSON object and leaves an omitted amount omitted", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-policy-json-"));
    directories.push(directory);
    let generations = 0;
    const model = createPolicyModel({
      policy: "structured",
      optionalAmount: true,
      generateText: async () => {
        generations += 1;
        return {
          response:
            '{"tasks":[{"person":"Sam","action":"Send the itinerary","deadline":"March 1"}]}',
          inputTokens: 3,
          outputTokens: 4,
        };
      },
    });
    const result = await runPolicy({
      model,
      policy: "structured",
      optionalAmount: true,
      fixtureId: "austin-trip",
      database: join(directory, "run.sqlite"),
    });
    expect(generations).toBe(1);
    expect(result.saves).toBe(1);
    expect(result.strict.final).toBe(1);
    expect(result.finalTasks[0]).not.toHaveProperty("amount");
    expect(result.amounts.omitted).toBe(1);
    expect(result.terminalStops).toBe(1);
  });

  it("keeps an invented amount and does not treat it as absent", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-policy-invented-"));
    directories.push(directory);
    const result = await runPolicy({
      model: createPolicyModel({
        policy: "structured",
        optionalAmount: true,
        generateText: async () => ({
          response:
            '{"tasks":[{"person":"Sam","action":"Send the itinerary","deadline":"March 1","amount":"1"}]}',
          inputTokens: 1,
          outputTokens: 1,
        }),
      }),
      policy: "structured",
      optionalAmount: true,
      fixtureId: "austin-trip",
      database: join(directory, "run.sqlite"),
    });
    expect(result.strict.final).toBe(0);
    expect(result.core.final).toBe(true);
    expect(result.amounts.invented).toBe(1);
    expect(result.finalTasks[0]?.amount).toBe("1");
  });

  it("executes the original checklist only when the validator accepts it unchanged", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-policy-d-"));
    directories.push(directory);
    const accepted = await runPolicy({
      model: createPolicyModel({
        policy: "validated",
        generateText: scriptedJson([
          '{"tasks":[{"person":"Sam","action":"Send the itinerary","deadline":"March 1","amount":""}]}',
          '{"accept":true}',
        ]),
      }),
      policy: "validated",
      fixtureId: "austin-trip",
      database: join(directory, "accept.sqlite"),
    });
    expect(accepted.generations).toBe(2);
    expect(accepted.saves).toBe(1);
    expect(accepted.finalTasks[0]?.person).toBe("Sam");
    const rewritten = await runPolicy({
      model: createPolicyModel({
        policy: "validated",
        generateText: scriptedJson([
          '{"tasks":[{"person":"Sam","action":"Send the itinerary","deadline":"March 1","amount":""}]}',
          '{"accept":true,"tasks":[{"person":"Alex","action":"Invented","deadline":"December 7","amount":"1"}]}',
        ]),
      }),
      policy: "validated",
      fixtureId: "austin-trip",
      database: join(directory, "rewrite.sqlite"),
    });
    expect(rewritten.saves).toBe(0);
    expect(rewritten.rejectedOutputs).toBe(1);
    const rejected = await runPolicy({
      model: createPolicyModel({
        policy: "validated",
        generateText: scriptedJson([
          '{"tasks":[{"person":"Sam","action":"Send the itinerary","deadline":"March 1","amount":""}]}',
          '{"accept":false}',
        ]),
      }),
      policy: "validated",
      fixtureId: "austin-trip",
      database: join(directory, "reject.sqlite"),
    });
    expect(rejected.saves).toBe(0);
    expect(rejected.strict.final).toBeNull();
  });

  it("resumes a killed terminal save once, before and after the commit", async () => {
    const directory = mkdtempSync(join(tmpdir(), "larkx-policy-recover-"));
    directories.push(directory);
    const script = fileURLToPath(
      new URL("../../examples/capability-bench/extraction/policies.mjs", import.meta.url),
    );
    const beforeDb = join(directory, "before.sqlite");
    const killed = await runNode([
      script,
      "--scripted",
      "--policies",
      "terminal",
      "--schemas",
      "required",
      "--fixtures",
      "austin-trip",
      "--interrupt",
      "before",
      "--database",
      beforeDb,
      "--output",
      join(directory, "before.json"),
    ]);
    expect(killed.signal).toBe("SIGKILL");
    const pending = journal(beforeDb);
    expect(pending.saved).toBe(0);
    const resumedBefore = await runNode([
      script,
      "--scripted",
      "--policies",
      "terminal",
      "--schemas",
      "required",
      "--fixtures",
      "austin-trip",
      "--database",
      beforeDb,
      "--resume",
      pending.runId,
      "--output",
      join(directory, "before-resume.json"),
    ]);
    expect(resumedBefore.code).toBe(0);
    const afterResume = journal(beforeDb);
    expect(afterResume.saved).toBe(1);
    const beforeReport = JSON.parse(
      readFileSync(join(directory, "before-resume.json"), "utf8"),
    ) as {
      rows: { generations: number; strict: { final: number | null }; saves: number }[];
    };
    expect(beforeReport.rows[0]?.generations).toBe(0);
    expect(beforeReport.rows[0]?.saves).toBe(1);
    expect(beforeReport.rows[0]?.strict.final).toBe(1);

    const afterDb = join(directory, "after.sqlite");
    const committed = await runNode([
      script,
      "--scripted",
      "--policies",
      "terminal",
      "--schemas",
      "required",
      "--fixtures",
      "austin-trip",
      "--interrupt",
      "after",
      "--database",
      afterDb,
      "--output",
      join(directory, "after.json"),
    ]);
    expect(committed.signal).toBe("SIGKILL");
    const saved = journal(afterDb);
    expect(saved.saved).toBe(1);
    const resumedAfter = await runNode([
      script,
      "--scripted",
      "--policies",
      "terminal",
      "--schemas",
      "required",
      "--fixtures",
      "austin-trip",
      "--database",
      afterDb,
      "--resume",
      saved.runId,
      "--output",
      join(directory, "after-resume.json"),
    ]);
    expect(resumedAfter.code).toBe(0);
    const still = journal(afterDb);
    expect(still.saved).toBe(1);
    expect(still.updatedAt).toBe(saved.updatedAt);
    expect(still.outputSha256).toBe(saved.outputSha256);
    const afterReport = JSON.parse(readFileSync(join(directory, "after-resume.json"), "utf8")) as {
      rows: { generations: number; saves: number }[];
    };
    expect(afterReport.rows[0]?.generations).toBe(0);
    expect(afterReport.rows[0]?.saves).toBe(0);
  }, 30_000);
});

describe("inference adapter boundary", () => {
  it("does not name business tools in the level 1-5 generator", () => {
    const source = readFileSync(
      new URL("../../examples/capability-bench/extraction/engine.mjs", import.meta.url),
      "utf8",
    );
    expect(source).not.toContain("save_checklist");
    expect(source).not.toContain("read_source");
    expect(source).not.toContain("defineChatSessionFunction");
  });
});

function toolCall(
  name: string,
  tasks: readonly {
    readonly person: string;
    readonly action: string;
    readonly deadline: string;
    readonly amount: string;
  }[],
) {
  return {
    message: null,
    finish: "tool_calls" as const,
    calls: [{ id: "call-0", name, arguments: { tasks } }],
  };
}

function scriptedJson(responses: readonly string[]) {
  let index = 0;
  return async () => {
    const response = responses[index] ?? "";
    index += 1;
    return { response, inputTokens: 1, outputTokens: 1 };
  };
}

function runNode(args: readonly string[]) {
  return new Promise<{ code: number | null; signal: NodeJS.Signals | null; stderr: string }>(
    (resolve, reject) => {
      const child = spawn(process.execPath, args, {
        cwd: fileURLToPath(new URL("../..", import.meta.url)),
      });
      let stderr = "";
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.on("error", reject);
      child.on("close", (code, signal) => {
        resolve({ code, signal, stderr });
      });
    },
  );
}

function journal(database: string) {
  const db = new DatabaseSync(database);
  const run = db.prepare("select run_id from workflow_runs").get() as
    { run_id: string } | undefined;
  const steps = db.prepare("select status, updated_at, output_json from workflow_steps").all() as {
    status: string;
    updated_at: number;
    output_json: string | null;
  }[];
  db.close();
  const saved = steps.filter(
    (step) => step.status === "COMPLETED" && (step.output_json ?? "").includes('"saved":true'),
  );
  return {
    runId: run?.run_id ?? "",
    saved: saved.length,
    updatedAt: saved[0]?.updated_at ?? null,
    outputSha256: saved[0]?.output_json ?? null,
  };
}

function scripted(seen: string[]) {
  let calls = 0;
  return {
    id: "scripted",
    model: "scripted",
    capabilities: { toolCalling: true as const },
    async complete(request: {
      readonly messages: readonly { readonly role: string; readonly content?: string }[];
    }) {
      calls += 1;
      const system = request.messages.find((message) => message.role === "system")?.content ?? "";
      const user = request.messages
        .filter((message) => message.role === "user")
        .map((message) => message.content ?? "")
        .join("\n");
      seen.push(user);
      if (system.startsWith("You are task-agent")) {
        const saved = request.messages.some((message) => message.role === "tool");
        if (saved) {
          return { message: "Saved the transferred line.", finish: "stop" as const, calls: [] };
        }
        return {
          message: null,
          finish: "tool_calls" as const,
          calls: [
            {
              id: "call-0",
              name: "save_checklist",
              arguments: {
                tasks: [
                  { person: "Sam", action: "Send the itinerary", deadline: "March 1", amount: "" },
                ],
              },
            },
          ],
        };
      }
      if (calls > 1) {
        return { message: "Transferred one line.", finish: "stop" as const, calls: [] };
      }
      return {
        message: null,
        finish: "tool_calls" as const,
        calls: [
          {
            id: "call-0",
            name: "task-agent",
            arguments: { task: "Sam should send the itinerary by March 1." },
          },
        ],
      };
    },
  };
}
