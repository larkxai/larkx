# Capability bench results

Linux CPU, node-llama-cpp 3.22.4, one process per model. Temperature 0. Context 2048. Max 256 tokens. Peak is `VmHWM` for that process, including the weights.

The chat wrapper resolved to node-llama-cpp's Qwen wrapper (variation 3). Envelope modes and `native` set that wrapper's `thoughts` to `discourage` and, for the envelope modes, appended `/no_think`. `native-think` left thoughts on `auto` and allowed 128 thought tokens. The `wrapper.reasoning` field in the JSON files is the library default (`auto`) from a separate probe that did not pass `thoughts`. The runs themselves passed `discourage` except `native-think`.

Raw is the model output with no repair. Assisted applies the document adapter's truncated-JSON close and checklist salvage. It changed one result: Qwen3-0.6B Q4 `grammar-json` intent, where the grammar filled `calls` with empty objects until the token limit and the closer made the JSON parse. The other 22 unparsed replies stayed failures. Native scores are engine-structured, not assisted.

Columns are the nine cases, in order: intent summary, intent checklist, tool choice, arguments, tool result, do not delegate, delegate, multi-step, terminate. `P` is a raw pass. `F` is a raw fail.

| Model             |    Peak | app-json            | custom-json         | grammar-json        | native              | native-think        |
| ----------------- | ------: | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- |
| Qwen3-0.6B Q4_K_M | 1.28 GB | `F F F F F F F F F` | `P P F F P F F F P` | `F P F F P F F F P` | `P P P P P P P P P` | `P F P P P P P P P` |
| Qwen3-0.6B Q8_0   | 1.83 GB | `F F F F F F F F F` | `P P F F P F F F P` | `P P F F P F F F P` | `P P P P P P P P P` | `P P P P P P P P P` |
| Qwen3-1.7B Q4_K_M | 2.58 GB | `F F P P P P P P P` | `P P F F P F F F P` | `P P F F P F F F P` | `P P P P P P P P P` | `P P P P P P P P P` |
| Qwen3-1.7B Q8_0   | 4.21 GB | `F F P P P P F P P` | `P P F F P F F F P` | `P P F F P F F F P` | `P P P P P P F P P` | `P P P P P P F P P` |
| Qwen3-4B Q4_K_M   | 5.12 GB | `F F P P P P P P P` | not run             | not run             | `P P P P P P P P P` | not run             |

Raw totals: 0.6B Q4 app-json 0/9, native 9/9. 0.6B Q8 app-json 0/9, native 9/9. 1.7B Q4 app-json 7/9, native 9/9. 1.7B Q8 app-json 6/9, native 8/9. 4B Q4 app-json 7/9, native 9/9.

Envelope modes used one generation per case, about 0.5–1.5 s on 0.6B and 1–3 s on 1.7B. Native tool cases used two generations (the call, then the answer). `native-think` was about three to four times the non-thinking native time and was not more accurate, except that 0.6B Q4 thinking labeled “Create a checklist.” as `summary`.

## What failed

`app-json` is the Document Assistant system string. On both 0.6B quants the reply was usually `{"message": null, "finish": "tool_calls"}` with no calls. That is the same invalid response the document runs hit. The parser rejects it. Salvage cannot invent a call.

`custom-json` and `grammar-json` drop the document-specific sentence. 0.6B and 1.7B then answer classification, the door code, and termination inside `message` (4/9). They still do not emit a tool call. Multi-step answers without reading the note, and the door code is the invented value `1234` or `123456`. The grammar makes the object valid. It does not make the model select a tool. On 0.6B Q4 it also spent the token budget on empty call objects.

`native` gives the model `read_note`, `save_plan`, and `planner` through `defineChatSessionFunction`. 0.6B Q4, 0.6B Q8, 1.7B Q4, and 4B Q4 pass all nine cases. The 0.6B call for “Read note.txt.” is `read_note` with `name: "note.txt"`, and the following generation contains `2468`.

1.7B Q8 is the exception. For “Create a plan for packing.” the app envelope called `read_note` instead of `planner`. Native called `planner` and then also `read_note` on a file name it made up. Q8 was not better than Q4.

1.7B Q4 and 4B Q4 already pass tool choice, arguments, the tool result, both delegation cases, multi-step, and termination on the document envelope. They fail the two intent cases because that prompt says to set `finish` to `tool_calls` when a tool is needed, and with no tools the model still emits `tool_calls` and an empty `calls` array.

## Bottleneck

For Qwen3-0.6B the bottleneck is the tool-calling adapter, not the weights, the Q4 quant, or the inference engine. The same process, the same GGUF, and the same Qwen chat wrapper pass all seven capabilities when node-llama-cpp's native function calling is used, and pass none of them through the document JSON envelope. Q8_0 does not change that. Turning thinking on is slower and, on the Q4 file, worse for one classification.

The document system sentence makes 0.6B worse (0/9 versus 4/9 on the shorter envelope). The shorter envelope is still not enough, because the model writes the action as prose in `message` instead of a `calls` entry. Constrained JSON does not fix that.

For Qwen3-1.7B, basic tool selection on the document envelope already works at Q4. The earlier document-assistant failures (checklist JSON left unclosed or with `title` inside the items array, and copying the instructions as items) are a harder structured payload than this bench. They are not “the model cannot call a tool.” Native function calling removes the two intent failures and is the more reliable interface, including for 1.7B. Q8 does not repair the document envelope and is slightly worse on the delegation case.

The 4B Q4 control matches 1.7B Q4: the document envelope fails only the no-tool intent cases, and native passes all nine. Model size is not what separates 1.7B from 4B on these seven capabilities.

These runs do not use Cactus and do not say what a phone will do. The Q4 files are the bartowski `Q4_K_M` builds the document example already downloads. The Q8 files are the official `Qwen/Qwen3-0.6B-GGUF` and `Qwen/Qwen3-1.7B-GGUF` `Q8_0` weights. Cactus downloads its own `qwen3-0.6b` and `qwen3-1.7b` files.

## Device check

No physical device was available. Cactus already passes tools as native function calls (`functionCalls`) with `enableThinking: false` and does not use this JSON envelope. Field Inspection was not changed, and it does not run these tasks. The commands and the gap are in `README.md`.
