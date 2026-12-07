# Extraction and transfer benchmark

This bench asks whether a small local Qwen3 model can extract facts, put them in a function call, and pass them to a second LarkX agent. It does not change the Document Assistant or Field Inspection. The seven-task results in the parent directory stay as they are.

Levels 1–5 call `LlamaChat.generateResponse` directly. Function definitions have no handlers. Level 6 and the four architectures use the LarkX runtime, which executes `save_checklist`, `read_source`, and local delegation. The model adapter only returns the call.

## Settings

node-llama-cpp 3.22.4. `QwenChatWrapper` variation 3, thinking discouraged, temperature 0, seed 1, context 4096, thought budget 0. Q4_K_M weights:

- `~/.larkx/document-agent/models/qwen3-0.6b-q4_k_m.gguf` (bartowski)
- `~/.larkx/document-agent/models/qwen3-1.7b-q4_k_m.gguf` (bartowski)
- `~/.larkx/document-agent/models/qwen3-4b-q4_k_m.gguf` (official Qwen)

One model process at a time. Peak memory is `VmHWM`. A truncated generation is not a success. JSON is not repaired.

## Levels

1. Plain answer to one question.
2. The same fact as one JSON object with an `answer` string, prompted and grammar-constrained. The prompt does not include an example value.
3. `create_task` with `person`, `action`, and `deadline`. No call when the document has no complete item.
4. `save_tasks` with an array of source sentences. The fixtures include 0, 1, 3, 5, and 10 items.
5. `save_tasks` with objects. An empty string is the correct value for a field the document does not state. `amount` is included so a model that invents a number is scored as wrong. This library's grammar treats every property as required, so the field is always emitted. Level `5p` repeats that object without a function call: prompted JSON, then the same object under `LlamaJsonSchemaGrammar`. Grammar and functions cannot be combined.

`--session-baseline` repeats level 3 with `LlamaChatSession.promptWithMeta`. The handler returns `{ recorded: true }` and does not save or read. The parent directory's `native` mode remains the high-level baseline for the original seven tasks.

## Architectures

`agents.mjs` runs the same fixtures through four LarkX setups. Final checklists are scored the same way. The child in B and C does not receive the original document.

| Id  | Setup                                                                             |
| --- | --------------------------------------------------------------------------------- |
| `a` | One agent reads the document in its prompt and saves the checklist.               |
| `b` | The parent delegates a plain-text `task` string. The child sees only that string. |
| `c` | The parent delegates a `tasks` array. The child sees only that JSON.              |
| `d` | The parent delegates a document id. The child calls `read_source` for that id.    |

`--interrupt decision` stops after the parent model decision is committed and before the child runs. `--interrupt child` stops after the child result is committed. `--fail-save` makes the first `save_checklist` throw. Those flags record the runtime's current recovery behavior. They do not add a new retry API.

## Commands

```bash
pnpm --filter @larkxai/example-document-agent build
node examples/capability-bench/extraction/run.mjs \
  --model ~/.larkx/document-agent/models/qwen3-0.6b-q4_k_m.gguf \
  --label qwen3-0.6b-q4
node examples/capability-bench/extraction/agents.mjs \
  --model ~/.larkx/document-agent/models/qwen3-0.6b-q4_k_m.gguf \
  --label qwen3-0.6b-q4
```

Repeat with `qwen3-1.7b-q4_k_m.gguf` and `qwen3-4b-q4_k_m.gguf`. `--levels` accepts `1` through `5` and `5p`. `--fixtures`, `--repeats`, and `--architectures` take comma-separated names. Measurements are in `RESULTS.md`. These runs are desktop CPU. They do not say what a phone will do.

## Completion policies

`policies.mjs` reruns the same twelve fixtures under four application policies. It does not change the architectures above. `A` lets the model decide when to stop. `B` stops only after `commit_checklist` has a committed success. `C` asks for one JSON object and turns that object into `save_checklist` only when it is schema-valid and has no surrounding prose. `D` adds a second generation that may only reply `{"accept":true}` or `{"accept":false}`. A rejection is not executed, and a rewritten checklist is ignored. `--schemas required,optional` repeats every policy with `amount` required and with `amount` optional. The strict scorer is unchanged. Omitted and invented amounts are counted separately.

```bash
node examples/capability-bench/extraction/policies.mjs \
  --model ~/.larkx/document-agent/models/qwen3-0.6b-q4_k_m.gguf \
  --label qwen3-0.6b-q4 \
  --policies autonomous
```

`--interrupt before` stops after the terminal call is requested and before its handler runs. `--interrupt after` stops after that result is committed. Measurements for this comparison are in `POLICIES.md`.
