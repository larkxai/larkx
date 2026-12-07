import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runCase } from "../../examples/capability-bench/extraction/agents.mjs";
import {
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
