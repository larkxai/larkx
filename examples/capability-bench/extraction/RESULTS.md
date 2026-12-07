# Extraction and transfer results

Desktop CPU only. These runs do not say what a phone will do. Twelve fixtures and one to three generations per case are not a reliability claim.

The question was whether small local models can extract facts and pass them between two LarkX agents. Levels 1–5 call `LlamaChat.generateResponse` and do not execute tools. Level 6 and architectures A–D use the LarkX runtime. The runtime owns `save_checklist`, `read_source`, and local delegation. Nothing in the adapter fills in a missing fact or turns assistant text into a tool call.

## Setup

| Item            | Value                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Engine          | node-llama-cpp 3.22.4, CPU. The Vulkan binary was not compatible and was not used.                                                       |
| Wrapper         | `QwenChatWrapper` variation 3, thoughts discouraged, thought budget 0                                                                    |
| Sampling        | temperature 0, seed 1. This is not bit-stable across processes.                                                                          |
| Context         | 4096. A completion whose `contextShiftMetadata` is set is discarded. The throw in the shift strategy does not stop the library fallback. |
| Generation caps | 256 tokens for levels 1–3, 768 for level 4, 1024 for level 5, 512 for each agent call                                                    |
| Agent limits    | `maxIterations` 4, `maxToolCalls` 3, `maxContextChars` 12000, same for every agent                                                       |
| Machine         | Linux 6.12.115+ x64, Intel Xeon, no GPU. Peak is `VmHWM` for that process.                                                               |
| Date            | 2026-12-07                                                                                                                               |

Checksums of the GGUF files used for every row below:

| Model             | File                                    | sha256                                                             |
| ----------------- | --------------------------------------- | ------------------------------------------------------------------ |
| Qwen3-0.6B Q4_K_M | bartowski `Qwen_Qwen3-0.6B-Q4_K_M.gguf` | `9acfc1e001311f34b4252001b626f2e466d592a42065f66571bff3790d4e1b14` |
| Qwen3-1.7B Q4_K_M | bartowski `Qwen_Qwen3-1.7B-Q4_K_M.gguf` | `72c5c3cb38fa32d5256e2fe30d03e7a64c6c79e668ad84057e3bd66e250b24fb` |
| Qwen3-4B Q4_K_M   | official `Qwen3-4B-Q4_K_M.gguf`         | `7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5` |

Peak process memory, one model at a time:

| Model | Levels 1–5 | Agents A–D |
| ----- | ---------: | ---------: |
| 0.6B  |    1.59 GB |    1.59 GB |
| 1.7B  |    2.98 GB |    3.01 GB |
| 4B    |    5.92 GB |    6.00 GB |

## Scoring

Normalization is case-folding, removing `$` and `,`, and collapsing whitespace. A missing field matches `""`, `none`, `unspecified`, `not specified`, `unknown`, or `n/a`. Think tags and markdown fences are stripped. JSON is parsed as written. Truncated JSON is not closed.

An item is a strict match only when person, action, deadline, and amount all match. Person is exact after normalization. Action, deadline, and amount match when the actual text contains the expected fact. A digit must not continue a numeric token, so `August 1` does not match `August 10`, `86` does not match `186` or `860`, and `December 7` does not match `December 17`. A shorter fragment is not a match: `pay invoice` does not match `Pay invoice 441`, and `file` does not match `File the receipt`. Added words still match, so `send the itinerary by March 1` matches the action `Send the itinerary`. An empty expected set with any emitted item scores F1 0. A missing native call scores F1 0 rather than an empty list. `maxTokens` scores F1 0. A runtime status of `COMPLETED` is not success.

The agent tables below were rescored with that rule. Five committed calls that the earlier substring rule had marked exact are not exact: 1.7B's vendor-invoice saves of `pay invoice` on all four architectures, and the 4B reference save of `file` on the unnamed receipt. Level 1–5 rows in the JSON files did not change under the new rule. The JSON files still store the F1 written at run time.

Level 2 asks for `{"answer":""}` when the fact is absent. That empty string is a hit. A sentence that explains the absence is not, even when the sentence is true.

The first level 2 prompt contained the example `{"answer":"<fact>"}`. 0.6B and 1.7B copied that placeholder. Those rows stay in `qwen3-*-q4.json` and are not the numbers below. The reported level 2 and the prompted nested comparison use the prompt with no example value (`*-pass2.json`).

Strict checklist F1 treats an invented amount as a miss. Several agent saves had the right person, action, and deadline and the amount `"1"` on a document that states no amount. Those are reported separately as core-complete. They are not counted as strict successes.

## Capability matrix

Exact strict matches out of 12, then mean F1. Level 3 is `generateResponse` with no handler. The session column is the existing `promptWithMeta` baseline, whose handler only returns `{recorded:true}`.

| Model |         Text |         JSON | JSON grammar | Scalar native | Session baseline |       Array | Nested native |
| ----- | -----------: | -----------: | -----------: | ------------: | ---------------: | ----------: | ------------: |
| 0.6B  | 10/12, 0.833 | 10/12, 0.833 |  9/12, 0.750 |   3/12, 0.250 |      2/12, 0.167 | 4/12, 0.538 |   3/12, 0.383 |
| 1.7B  | 10/12, 0.833 | 11/12, 0.917 | 11/12, 0.917 |  10/12, 0.833 |      9/12, 0.750 | 5/12, 0.679 |   7/12, 0.625 |
| 4B    | 12/12, 1.000 | 11/12, 0.917 | 11/12, 0.917 |   9/12, 0.750 |      9/12, 0.750 | 6/12, 0.734 |   9/12, 0.806 |

Prompted nested JSON, same object, no function call (`5p`):

| Model | Prompted JSON | Grammar-constrained JSON |
| ----- | ------------: | -----------------------: |
| 0.6B  |   6/12, 0.677 |              4/12, 0.529 |
| 1.7B  |   8/12, 0.786 |              2/12, 0.167 |
| 4B    |   9/12, 0.847 |              2/12, 0.222 |

Repeats, new processes, temperature 0:

| Model | What was repeated             | Result                                                                         |
| ----- | ----------------------------- | ------------------------------------------------------------------------------ |
| 0.6B  | Level 1, two more runs        | 20/24, F1 0.833. Same mean as the first run.                                   |
| 1.7B  | Levels 1 and 3, two more runs | Text 20/24, F1 0.833. Scalar 19/24, F1 0.792. The first scalar run was 0.833.  |
| 4B    | Levels 1 and 3, two more runs | Text 24/24, F1 1. Scalar 18/24, F1 0.750. The first scalar run was also 0.750. |

Mean latency and tokens for one completion on the first pass, except level 2, which is the corrected prompt:

| Model | Text           | JSON    | Scalar          | Array           | Nested native    | Nested prompted |
| ----- | -------------- | ------- | --------------- | --------------- | ---------------- | --------------- |
| 0.6B  | 458 ms, 134/7  | 505 ms  | 900 ms, 322/19  | 1692 ms, 306/64 | 2350 ms, 372/97  | 2269 ms         |
| 1.7B  | 935 ms, 134/9  | 1007 ms | 2302 ms, 324/28 | 3584 ms, 303/58 | 4764 ms, 373/79  | 5163 ms         |
| 4B    | 1713 ms, 134/6 | 2221 ms | 5320 ms, 324/31 | 7413 ms, 303/54 | 11009 ms, 373/87 | 10805 ms        |

Input and output token means are the pair after the latency. Level 2 input was about 147 tokens. No measured completion reported a context shift.

## Where each model starts to fail

**0.6B.** Single facts and a one-field JSON object are mostly right (10/12). The shared text misses are the 10-item list and the unnamed person. Native scalar calls fall to 3/12: the model often answers in prose, including `"None of the provided information contains a complete action item."` on the launch brief, which does contain three complete items. On the rent note it calls `create_task` for Priya Shah buying chairs, which the note explicitly does not assign. Inside LarkX the same model often writes the checklist as ordinary text:

```text
<tool>
{"name":"save_checklist","arguments":{"tasks":[
  {"person":"Alex","action":"update the landing page","deadline":"December 7","amount":""},
  {"person":"Sarah","action":"review onboarding","deadline":"December 8","amount":""},
  {"person":"Mark","action":"prepare the demo","deadline":"December 10","amount":""}
]}}
</tool>
```

The engine stop reason was `eogToken` and `calls` was empty. The runtime stored that text and completed the run. The checklist tool never ran. The facts were in the journal as a model message, not as a validated tool result. The adapter did not promote the text into a call. Strict agent success is 0/12 in every architecture. The first break is the native function-call channel, not reading the sentence.

**1.7B.** Text, one-field JSON, and scalar calls are in the same range (10/12, 11/12, 10/12). The scalar misses invent a task on the rent note and select Jordan's flight instead of Sam's itinerary. The string array is the first sharp drop. Recall of the real lines is often 1, and precision falls because the model also copies discussion that assigns no work:

```text
["Alex should update the landing page by December 7.",
 "Sarah should review onboarding by December 8.",
 "Mark should prepare the demo by December 10.",
 "The team discussed the launch budget.",
 "No decision was made about advertising."]
```

Nested native calls are better than that array (7/12) and worse than prompted JSON of the same object (8/12). In the agent loop the best committed checklist is strict on 3/12 for the single agent and for structured transfer. A later call often replaces that checklist with an empty one and the run then hits the tool limit and becomes `FAILED`. The correct call is still in the journal. The vendor-invoice save `pay invoice` is not one of those strict calls, because it drops the invoice number.

**4B.** Text was exact on all 12 fixtures in the first run and both repeats (36/36). One-field JSON misses only the unnamed receipt, where the model writes a sentence instead of `""`. Nested native extraction is 9/12, including the 3-item, 5-item, and 10-item lists. The agent path still saves a strictly correct checklist on only 4/12. On the launch brief, five-review, ten-ops, and the buried plan, the saved people, actions, and deadlines match and every amount is the invented string `"1"`. That is a schema-filling failure on a field the document does not contain. Core-complete agent saves, ignoring amount, are 10/12 for one agent and 10/12 for structured transfer.

## Architecture comparison

Same 12 documents, same checklist schema, same limits. Strict means every field matches, including amount. Core means every expected item has the right person, action, and deadline on the best committed `save_checklist` call. Generations are real `complete` calls.

| Model | Single agent                                             | Text transfer                            | Structured transfer                                      | Reference transfer                      |
| ----- | -------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------- | --------------------------------------- |
| 0.6B  | strict 0/12, core 0/12, 16 calls, 30 s                   | strict 0/12, core 0/12, 18 calls, 22 s   | strict 0/12, core 0/12, 12 calls, 27 s                   | strict 0/12, core 0/12, 12 calls, 9 s   |
| 1.7B  | strict 3/12 best (2/12 last), core 8/12, 41 calls, 146 s | strict 2/12, core 4/12, 145 calls, 358 s | strict 3/12 best (2/12 last), core 8/12, 87 calls, 322 s | strict 0/12, core 4/12, 64 calls, 190 s |
| 4B    | strict 4/12, core 10/12, 24 calls, 211 s                 | strict 2/12, core 3/12, 27 calls, 160 s  | strict 3/12, core 10/12, 48 calls, 461 s                 | strict 3/12, core 8/12, 60 calls, 456 s |

Reference transfer of the document id was exact on 12/12 for 1.7B and 4B, and 0/12 for 0.6B. 0.6B stopped after one generation without a native call. Text transfer leaked a non-task document line into the child message on 1, 3, and 2 fixtures for 0.6B, 1.7B, and 4B. Structured transfer and reference transfer leaked on 0 fixtures. The reference child is allowed to see the document because it called `read_source`. That tool result is not counted as a leak.

1.7B text transfer created 33 child runs across 12 fixtures. The parent delegated again instead of stopping. Structured transfer created 25. Reference transfer created 12, one child each. 4B stayed near one child, except when a tool failed.

Final status is a poor summary. 0.6B was `COMPLETED` on 48/48 agent runs and strictly correct on 0. 1.7B was `COMPLETED` on 7, 6, 6, and 12 of 12 for A–D, while several `FAILED` runs still contain an earlier exact save.

## Intermediate results

A committed tool call stays in `workflow_steps` when a later call is worse.

1.7B single agent, unnamed receipt: the first `save_checklist` was a strict match, then the model called it again with an empty list until `maxToolCalls` failed the run. The last in-memory checklist scores 0. The first call remains the best committed result. The vendor-invoice call in the same pattern saved `pay invoice` and `$4,250`, which is not a strict match. Rent-note and empty-standup stayed exact because the empty checklist is the right answer there. Across A–D, 9 of 12 single-agent runs saved more than once.

4B did not show that overwrite pattern. Its strict misses are wrong fields inside the one save it kept. Launch brief, one agent, one call, then a normal stop:

```json
{
  "tasks": [
    {
      "person": "Alex",
      "action": "update the landing page",
      "deadline": "December 7",
      "amount": "1"
    },
    { "person": "Sarah", "action": "review onboarding", "deadline": "December 8", "amount": "1" },
    { "person": "Mark", "action": "prepare the demo", "deadline": "December 10", "amount": "1" }
  ]
}
```

The isolated level 5 call for this fixture scored F1 1, with `amount:""`. The agent instruction asked for the same empty string. The agent call filled `"1"`. The parent in structured transfer delegated those same invented amounts, and the child saved them unchanged. Transfer of the parent's extraction was faithful. The extraction itself had already invented the amount. The child did not repair it, and it was not given a repair step.

4B text transfer often never delegated (one generation, transfer F1 0) on the multi-item notes. The core-complete count is 3/12 against 10/12 for the single agent and for structured transfer. Plain text was the worst channel for this model.

## Representative failures by cause

| Cause                             | Example                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source selection                  | 1.7B and 4B scalar calls pick Jordan's flight on the Austin note. The only assigned task is Sam's itinerary. The flight is a statement, not an assignment.                                                                                                                                                                                              |
| Absence                           | All three models, level 2, unnamed receipt. They explain that no person is named instead of writing `""`. 4B level 3 calls `create_task` for Lee's undated wiki edit and puts a sentence in `deadline`. The instruction was to make no call.                                                                                                            |
| Extra material                    | Level 4 arrays. The assigned sentences are usually present, and so are the budget, sticker, and dinner lines that assign nobody.                                                                                                                                                                                                                        |
| Long list                         | 0.6B and 1.7B text, ten-ops. Asked who packs the cables, they answer Wes. The note says Ruth. 4B answers Ruth.                                                                                                                                                                                                                                          |
| Native call channel               | 0.6B agent runs. The checklist JSON is in the assistant string inside `<tool>`, stop reason `eogToken`, no function call. Levels 4–5 show the same model can emit `functionCalls` for a shorter schema.                                                                                                                                                 |
| Grammar                           | Nested `LlamaJsonSchemaGrammar` on 4B returns `{"tasks":[]}` in 16 tokens for 10 of 12 documents, including the 10-item list. The same model fills the array when the grammar is off. An empty array is legal, and greedy decoding stops there. This library also treats every property as required, so the grammar cannot say that amount is optional. |
| Invented amount                   | 4B agent saves. Person, action, and deadline match on 10/12 single-agent fixtures. Amount is `"1"` wherever the document has no amount. Strict F1 is then 0.                                                                                                                                                                                            |
| Delegation loop                   | 1.7B. After a correct save it calls the tool or the child again. The run fails at the iteration limit. 4B usually stops after one save.                                                                                                                                                                                                                 |
| Child does not improve the parent | 4B structured launch brief. The child copies the parent's objects, including `amount:"1"`.                                                                                                                                                                                                                                                              |

## Recovery

Run on 4B, architecture C, vendor invoice, the configuration whose fresh run already transferred a strict checklist (4 generations, 34.1 s, 1728 input tokens, 219 output tokens, one save, child F1 1). `SIGKILL` is delivered from the runtime observer. No recovery behavior was added to the runtime.

**A. After the parent decision, before the child.** The killed database has one run, `run-mxd91v27-xo2cs009`, status `RUNNING`, and one step, `model-0`, the `task-agent` call with Casey, invoice 441, `$4,250`, April 18. There is no child row. Resume kept that run id. `model-0`'s `updated_at` did not change. The new events start at `agent-requested`, with no second parent decision. Resume used 3 generations, 25.4 s, 1350 input tokens, and 158 output tokens. The child saved one strict checklist. A fresh run was 4 generations and 34.1 s. The saved work is the one committed decision.

**B. After the child result, before the parent finishes.** The child `child-run-mxd928ec-ep97dld1-agent-0-0` was `COMPLETED` with `model-0`, `tool-0-0`, and `model-1`. The parent was `RUNNING` with `model-0` and `agent-0-0` committed. Resume kept both ids. Those five step timestamps did not change. Resume made one generation, the parent's closing message, in 19.4 s, with 763 input tokens and 137 output tokens. The in-memory save counter on resume is 0 because the save happened in the killed process. The journal still has one `tool-0-0` and no second tool step. This child had copied two extra sticker lines, so the preserved checklist is not strict. The recovery behavior is what was measured: same child, same steps, no duplicate save, parent completed.

**C. Child tool throws after a correct extraction.** The first child called `save_checklist` with the strict Casey task. The handler threw `Controlled checklist failure.` That child run is `FAILED` and its tool step is `FAILED`. The parent's first delegation is unchanged and still scores transfer F1 1. The runtime did not retry that child. The model delegated a second child, which saved an invented sticker task, and the parent then completed. The correct arguments remain on the failed child's `model-0`. There is no runtime API here that continues a `FAILED` child. Keeping the useful result is an application choice about which committed call to trust. A later successful call does not delete the earlier one, and it can be the wrong one.

## Hypotheses

**H1. Native function calling beats prompted JSON for structured transfer.** Not supported for this payload. Prompted nested JSON matched or beat native calls: 0.6B 0.677 against 0.383, 1.7B 0.786 against 0.625, 4B 0.847 against 0.806. Grammar-constrained nested JSON was worse still, because it legally emitted an empty array and stopped. This does not retract the seven-task result. There, native calls beat the custom `{message, finish, calls}` envelope. That envelope is a different format from a JSON object of the extracted tasks. The low-level `generateResponse` path also matched or beat the high-level session baseline on the scalar task.

**H2. Smaller models do better with scalars and simple arrays than with nested objects.** Supported for 1.7B scalars (0.833) over nested native objects (0.625), and not supported for the string array, which was worse than the nested object because it copied non-tasks. Not supported for 0.6B: scalar native F1 was 0.250 and nested native was 0.383, and both were below one-field JSON. Not supported for 4B: nested native (0.806) beat scalars (0.750). The stable pattern is that one fact is easier than a list, for every size tested.

**H3. Specialized agents improve accuracy by making each decision smaller.** Not supported. 4B structured transfer core-complete was 10/12, the same as one agent, at twice the generations (48 against 24) and twice the time (461 s against 211 s). 1.7B structured transfer matched the single agent's best strict score (3/12) and its core score (8/12), with 87 calls against 41, and it overwrote good saves. Text transfer was worse for both models. The child copied the parent's objects. It did not correct them.

**H4. A shared reference avoids loss and serialization, at the cost of reading the source again.** Supported on the mechanism, not on accuracy. 1.7B and 4B delegated the exact document id on 12/12 with no pasted document text. The child then called `read_source` and extracted again. 4B reference core-complete was 8/12 against 10/12 for the agent that already had the text, and it used 60 calls against 24. 1.7B reference core-complete was 4/12 against 8/12. For these short notes the reference did not lose the id, and it repeated the extraction.

**H5. Several specialized small agents can approach one larger agent.** Not supported. 1.7B structured transfer did not beat one 1.7B agent, and that pair did not beat one 4B agent on core fields (8/12 against 10/12) or on isolated nested extraction (7/12 against 9/12). 0.6B agents produced no core-complete checklist. Two agents also used more calls. The size effect shows up in the isolated tasks: text exactness went 10, 10, 12 and nested native exactness went 3, 7, 9.

**H6. Durable execution costs less than restarting after an interruption.** Supported for the two kill points on the 4B vendor run. Resume after the decision did not rewrite `model-0` and spent 3 generations instead of a fresh 4. Resume after the child spent 1 generation, left the child steps untouched, and did not save again. The absolute saving on this short task is one to three calls, not a different order of magnitude. Not supported as an automatic saving when the child tool fails. The runtime kept the failed child's correct call and did not continue that child. The model then did a new delegation and saved a worse checklist. Preserving the useful call is application logic on top of the journal that already exists.

## Recommendations

Keep one agent in front of the document until a model stops inventing the empty amount. 4B already extracts the three core fields on 10 of 12 fixtures in one runtime call. A second agent did not raise that number.

Leave amount off the required tool schema when the document may not contain one. Asking for `""` was not enough. 4B wrote `"1"`. The node-llama-cpp grammar cannot express an optional property, and on the nested array it collapsed to `[]`. Do not put that grammar in front of a checklist.

Do not parse `<tool>` text into a function call. 0.6B's launch-brief checklist was sitting in that text and was unscored on purpose. Promoting it would mix an application repair into the model measurement. For 0.6B, a native tool channel is the wrong interface for a multi-item checklist. A single question still works.

Prefer a structured delegation over a prose `task` string when a second agent is actually needed. 4B text transfer dropped core-complete from 10/12 to 3/12. Use a document id when the child must read an authorized source, knowing it will spend another extraction. These notes are short enough that the id did not help.

Treat a later tool call as a new claim, not as a replacement that erases the earlier one. 1.7B's exact saves are in the journal underneath an empty final call and a `FAILED` run. The existing resume path is enough for a killed process. A `FAILED` child is not retried in place. An application that wants the validated call has to read it from the committed step. That does not need a new runtime recovery mode.

Do not change the Document Assistant from these results. Its failure mode, a model that delegates without the document facts, is the same family as the text-transfer misses here. The isolated bench says the facts can be extracted. The agent bench says the required amount and the decision to stop are what the checklist path still gets wrong. The next measurement is that path on a device, with the same fixtures, not another orchestrator.

## Commands

From the repository root, after `pnpm --filter @larkxai/example-document-agent build` and a built `@larkxai/node`. The engine is imported from `examples/document-agent/node_modules/node-llama-cpp` and is not a workspace dependency.

```bash
node examples/capability-bench/extraction/run.mjs \
  --model ~/.larkx/document-agent/models/qwen3-4b-q4_k_m.gguf \
  --label qwen3-4b-q4 --session-baseline
node examples/capability-bench/extraction/run.mjs \
  --model ~/.larkx/document-agent/models/qwen3-4b-q4_k_m.gguf \
  --label qwen3-4b-q4-pass2 --levels 2,5p
node examples/capability-bench/extraction/agents.mjs \
  --model ~/.larkx/document-agent/models/qwen3-4b-q4_k_m.gguf \
  --label qwen3-4b-q4
```

Repeat the model path for `qwen3-0.6b-q4_k_m.gguf` and `qwen3-1.7b-q4_k_m.gguf`. `--repeats 2` runs the selected levels again. Recovery uses a fresh database per scenario:

```bash
node examples/capability-bench/extraction/agents.mjs \
  --model ~/.larkx/document-agent/models/qwen3-4b-q4_k_m.gguf \
  --label qwen3-4b-q4-recovery-decision \
  --architectures c --fixtures vendor-invoice --interrupt decision
node examples/capability-bench/extraction/agents.mjs \
  --model ~/.larkx/document-agent/models/qwen3-4b-q4_k_m.gguf \
  --label qwen3-4b-q4-recovery-decision-resume \
  --architectures c --fixtures vendor-invoice \
  --database examples/capability-bench/extraction/results/qwen3-4b-q4-recovery-decision-c-vendor-invoice.sqlite \
  --resume <root-run-id>
```

`--interrupt child` kills after `agent-committed` for `task-agent`. `--fail-save` throws on the first checklist write. Raw rows are in `extraction/results/*.json`. The step journals used for the agent rescore were 147 SQLite files, 15.4 MB, largest 136 KB. They are not committed. The JSON rows and this document are the retained measurements. Unit checks for the scorer and the scripted delegation path are `tests/capability-bench/extraction.test.ts`.
