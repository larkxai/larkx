# Document Assistant recording

Multiple agents. Any device. No cloud required.

The agents read the rental agreement and employment contract, calculate the obligations, and save a checklist. The deposit and move-in fall before the first salary payment. Those findings come from the files under `shared/fixtures/`. They are not a canned answer.

## macOS CLI

From a clean checkout, at the repository root:

```bash
pnpm install
pnpm --filter @larkxai/node exec sh scripts/build-native.sh
pnpm --filter @larkxai/protocol --filter @larkxai/host --filter @larkxai/node build
pnpm --filter @larkxai/example-document-agent build
pnpm --filter @larkxai/example-document-agent add node-llama-cpp@3.22.4
pnpm demo:documents -- --prepare-model
```

`node-llama-cpp` is installed for the desktop demo only. It is not a workspace dependency, because installing it builds llama.cpp. The command above pins 3.22.4. `--prepare-model` prints the curl line for each desktop GGUF. The default `--model local` file is Qwen3-8B Q4_K_M:

```text
~/.larkx/document-agent/models/qwen3-8b-q4_k_m.gguf
```

`--model` also accepts `qwen3-8b`, `qwen3-4b`, `qwen3-1.7b`, `qwen2.5-1.5b`, `scripted`, or a path to a local GGUF. The phone app selects `qwen3-0.6b` or `qwen3-1.7b`. Neither path calls a cloud model.

The CLI loads the selected file once, before the first agent runs, and reuses it for every agent. It disposes the model when the process exits. A completion does not load the file again and does not download anything. Turn on airplane mode after the file is on disk.

Each root run stores an immutable copy of its attachments beside the database, in `<database>.snapshots`. Resume reads that copy. Changing or deleting the original files does not change a run that already started.

```bash
pnpm demo:documents -- --model qwen3-8b \
  --file examples/document-agent/shared/fixtures/rental-agreement.md \
  --file examples/document-agent/shared/fixtures/employment-contract.md \
  --prompt "Analyze these documents. Identify my financial obligations, important deadlines and potential conflicts. Create and save a prioritized action plan."
```

Interactive chat and recovery:

```bash
pnpm demo:documents -- --interactive
pnpm demo:documents -- --resume <runId>
```

`--interrupt-after document-agent` stops the process with `SIGKILL` after that child result is committed. Start the same command with `--resume` and the same `--database`. The document agent is shown as recovered and is not driven again.

## iOS

From the repository root, after `pnpm install` and `pnpm --filter @larkxai/react-native build`:

```bash
cd examples/document-agent/react-native
pnpm exec expo run:ios --device
```

This is a development build. Expo Go cannot load the native runtime or Cactus. The app downloads `qwen3-0.6b` when the device is online, then initializes one model and keeps it for later messages. Send stays disabled until the header says the local model is ready. A later send does not download the model, including when the device is offline. The model is released when the app unloads.

The phone shows `qwen3-0.6b` and `qwen3-1.7b`. Qwen3-0.6B can be too small for reliable multi-agent tool calling. The app does not substitute a scripted sequence. Cactus publishes those two Qwen3 sizes; the desktop Qwen3-8B file is not a phone model.

## Android

From the same root install:

```bash
cd examples/document-agent/react-native
pnpm exec expo run:android --device
```

Use the same model download and airplane-mode order as iOS.

## In the app

1. Tap Examples. That attaches the rental agreement, employment contract, and travel itinerary.
2. Leave the flagship prompt, or edit it.
3. Send. The timeline is built from runtime events: agent name, child run, tool name, and completion.
4. Open a row for the child run id and duration.
5. The saved checklist and report stay on the device.
6. Tap Hold. The header says Hold armed, and Send is the only action that stays available. After the next child commits, the driver waits. The status says Interrupted. Force-quit the app. Relaunch. The conversation, attachment names, and timeline are still there. The banner says nothing is running until you resume. Resume continues the unfinished agents and marks the finished one recovered.
7. Tap a saved checklist or report to open it. A PDF the device cannot extract shows the error in the header and does not leave the app.

Attach also opens the system file picker for text, Markdown, and text-based PDF. A compressed PDF is rejected on device with a local error. Nothing is uploaded.

## Airplane mode

Download or copy the model first. Enable airplane mode. Send the flagship prompt with the example documents. The header shows Offline when the platform reports no connection. The run still uses the local model, the local database, and the local files.

The CLI prints the machine's actual route status. It also prints that the run does not use the network. A scripted test run is labeled `Inference: Scripted` and is not the recording.

## 60-second storyboard

1. 0–8s. Phone in airplane mode. Header: Document Assistant, Running on-device, local model ready, Offline, Powered by LarkX.
2. 8–16s. Tap Examples. The three fictional documents appear. The prompt asks for obligations, deadlines, conflicts, and a saved plan.
3. 16–40s. The timeline appears from real events: Orchestrator planning, Document Agent reading, Financial Agent calculating, Deadline Agent comparing dates, Action Plan Agent saving.
4. 40–50s. The answer shows the €1,200 rent, €2,400 deposit, €3,500 salary, and that the deposit and move-in are before January 5, 2027. The checklist is on the device.
5. 50–60s. Cut to the Mac. The same prompt in the terminal shows the native runtime, local inference, SQLite, and the same agent tree. No cloud call.

## Physical-device recording

1. Build and install with the iOS or Android command above. Expo Go cannot load the runtime.
2. Open the app while the phone is online. Wait until the header says the local model is ready. Send stays disabled until then.
3. Turn on airplane mode. Confirm the header says Offline.
4. Tap Examples. The rental agreement, employment contract, and travel itinerary appear on the composer.
5. Send the flagship prompt. The timeline names come from runtime events.
6. To record recovery, tap Hold. The header says Hold armed. After the next child commits, force-quit the app. Relaunch. The user message, attachment names, and timeline are restored. Resume continues the unfinished child and marks the finished one recovered.
7. Tap the saved checklist to open it.

## Known limitations

- On this Linux machine, Qwen3-8B Q4_K_M completed the flagship twice without interruption. Both runs read both documents, selected all four specialists, and finished with rent €1,200, deposit €2,400, salary €3,500, monthly remainder €2,300, and the December 10, 2026 deposit 26 days before the January 5, 2027 salary. The first `calculate_budget` arguments were rejected (invented 3000 and 5000). The tool returned the totals computed from the files, and the agent stopped with that result. The first report was rejected for an invented $1,500 and was replaced by the document plan; the following checklist cited the document dates and amounts. Durations were 18m54s and 18m14s. Recorded peak memory was 6.2 GB and 10.1 GB VmHWM.
- A third Qwen3-8B run was `SIGKILL`ed after the document agent committed (`--interrupt-after document-agent`, exit 137). Resume on the same database printed Document Agent Recovered, left that child at its original step count, did not start it again, saved one checklist, and completed the same flagship answer. Resume took 13m46s and peaked at 9.6 GB VmHWM.
- One Qwen3-4B Q4_K_M run on the same prompt completed the orchestrator in 17m09s and peaked at 3.9 GB VmHWM. It read both documents. The financial and deadline tools returned the same totals and the deposit-before-salary conflict. The first action-plan agent failed to return JSON. A later action-plan agent saved correct checklist items and no report. The final message is the tool JSON, including `daysBeforeIncome`, rather than the prose plan the 8B runs produced.
- One Qwen3-1.7B Q4_K_M run on the same prompt failed in 2m52s and peaked at 3.2 GB VmHWM. It read both documents, and the financial and deadline tools returned the document totals and the deposit conflict. It did not call `submit_facts`. The action-plan agent did not return JSON, the orchestrator stopped at the invalid-tool limit, and nothing was saved.
- Qwen2.5-1.5B attempts before these tool checks did not finish the analysis: the document agent skipped the employment contract, later tools used invented amounts and 2023 dates, and the orchestrator stopped at the invalid-tool limit. That file is still selectable. It is not the measured baseline.
- This environment did not launch an iOS simulator, an Android emulator, or Cactus on a device. The phone UI is implemented against the shared runtime and Cactus adapter. A device run is still required before the recording. Qwen3-0.6B is smaller than the desktop model that completed the flagship, so it is not a substitute for that recording.
- Desktop inference is a GGUF through `node-llama-cpp` 3.22.4. The phone models are Cactus `qwen3-0.6b` and `qwen3-1.7b`. They share prompts and tools. They are not the same weights.
- `--model scripted` is for automated tests. Do not use it in the recording.
- Compressed PDF text is not inflated on device. Attach text or Markdown, or a PDF whose text operators are stored uncompressed.
- Telemetry is off unless the app passes `telemetry`. This example does not.
- The Hold control pauses the live driver so a force-quit can be timed. While the process is gone, the runtime is not executing. The next launch only continues after Resume.
