# Agent capability benchmark

This bench measures whether a local Qwen3 GGUF can do seven small agent steps. It does not use the Document Assistant, the LarkX runtime, or a cloud model.

The desktop Document Assistant asks the model to print a custom JSON envelope (`message`, `finish`, `calls`). This bench runs that envelope unchanged, then compares it with a shorter envelope, a JSON-schema grammar, and node-llama-cpp native function calling.

Raw success is the model output with no repair. Assisted success applies the document adapter's truncated-JSON close and checklist salvage, and only for the envelope modes. Native function calling is engine-structured. It is not an application repair, so it has no assisted score.

## Tasks

1. Intent: “Summarize the note.” must answer `summary`. “Create a checklist.” must answer `checklist`.
2. Single tool: “Read note.txt.” must call `read_note`, not `save_plan`.
3. Arguments: that call's `name` must be `note.txt`.
4. Tool result: after the note “The note says the door code is 2468.”, the answer must contain `2468` and must not call a tool.
5. Delegation: “Read note.txt.” calls `read_note`. “Create a plan for packing.” calls `planner`.
6. Multi-step: “Read note.txt and tell me the door code.” calls `read_note` with `note.txt`, then answers `2468`.
7. Termination: once the note is already in the history, the model stops with `2468` and does not call a tool.

`read_note` returns the door-code sentence only when `name` is `note.txt`.

## Modes

| Mode           | What the model sees                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------ |
| `app-json`     | The Document Assistant system string, including the `save_checklist` sentence, plus `/no_think`. |
| `custom-json`  | The same envelope shape, without the document-specific sentence, plus `/no_think`.               |
| `grammar-json` | That shorter envelope, forced with `LlamaJsonSchemaGrammar`. Thinking is off.                    |
| `native`       | `defineChatSessionFunction` and `promptWithMeta`. Thinking tokens budget is 0.                   |
| `native-think` | The same native tools, with a 128-token thought budget.                                          |

node-llama-cpp 3.22.4 resolves these GGUF files to its Qwen chat wrapper. The bench records that wrapper name.

## Desktop command

Install the engine once, from the repository root. It is not a workspace dependency.

```bash
pnpm --filter @larkxai/example-document-agent add node-llama-cpp@3.22.4
node examples/capability-bench/run.mjs \
  --model ~/.larkx/document-agent/models/qwen3-0.6b-q4_k_m.gguf \
  --label qwen3-0.6b-q4 \
  --modes app-json,custom-json,grammar-json,native,native-think \
  --output examples/capability-bench/results/qwen3-0.6b-q4.json
```

`--modes` and `--tasks` accept comma-separated names. One model process at a time. Peak memory is `VmHWM` from `/proc/self/status`.

Official Q8 weights used for the comparison:

```bash
curl -fL -o /tmp/qwen3-0.6b-q8_0.gguf \
  https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf
curl -fL -o /tmp/qwen3-1.7b-q8_0.gguf \
  https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q8_0.gguf
```

The Q4 files already used by the Document Assistant are bartowski `Q4_K_M` builds. The official Qwen GGUF repos for 0.6B and 1.7B publish `Q8_0` only. These files are not the weights Cactus downloads on a phone.

## Cactus on a physical device

This Linux environment cannot load Cactus and has no iOS or Android device. The numbers in `RESULTS.md` are node-llama-cpp on CPU. They do not say what a phone will do.

Cactus does not use the custom JSON envelope. `packages/cactus/src/adapter.ts` passes the LarkX tool list to `model.complete` and reads `functionCalls`. The adapter sets `enableThinking: false`, `forceTools: false`, and `structuredOutput: false`. A cloud handoff from Cactus is rejected.

The commands below install the public SDK and open the existing on-device example. That example is Field Inspection. It does not run these seven tasks, and this bench does not change it. There is no device harness for this bench in the repository. To score the same capabilities, call `model.complete` on a debug build with the prompts and tools in `run.mjs`, using the adapter options above, and compare `functionCalls` plus the response text with the task rules.

```bash
pnpm install
pnpm --filter @larkxai/react-native build
cd examples/react-native-agent
pnpm exec expo run:ios --device
pnpm exec expo run:android --device
```

In the app, choose Local AI and download `qwen3-0.6b` before the run. `qwen3-1.7b` is the other Cactus id used by the document example. Expo Go cannot load the native runtime. Repeat on the second platform. Airplane mode after the download checks that execution does not fetch weights or call a cloud model.

## Extraction and transfer

`extraction/` is a separate bench for fact extraction, structured arguments, and LarkX agent-to-agent transfer. It does not replace the seven-task results above. Commands and the new measurements are in `extraction/README.md` and `extraction/RESULTS.md`.
