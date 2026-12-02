# Document Assistant recording

Multiple agents. Any device. No cloud required.

The agents read the rental agreement and employment contract, calculate the obligations, and save a checklist. The deposit and move-in fall before the first salary payment. Those findings come from the files under `shared/fixtures/`. They are not a canned answer.

## macOS CLI

```bash
pnpm install
pnpm --filter @larkxai/node exec sh scripts/build-native.sh
pnpm --filter @larkxai/protocol --filter @larkxai/host --filter @larkxai/node build
pnpm --filter @larkxai/example-document-agent build
cd examples/document-agent
pnpm add node-llama-cpp
```

Download a local GGUF, for example Qwen2.5-1.5B-Instruct Q4_K_M, and put it at:

```text
~/.larkx/document-agent/models/qwen2.5-1.5b-instruct-q4_k_m.gguf
```

`pnpm demo:documents -- --prepare-model` prints that path. Turn on airplane mode after the file is on disk.

```bash
pnpm demo:documents -- \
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

```bash
cd examples/document-agent/react-native
pnpm install
pnpm exec expo run:ios
```

This is a development build. Expo Go cannot load the native runtime or Cactus. The first launch downloads `qwen3-0.6b`. Airplane mode comes after that download finishes and the header says the local model is ready.

## Android

```bash
cd examples/document-agent/react-native
pnpm exec expo run:android
```

Use the same model download and airplane-mode order as iOS.

## In the app

1. Tap Examples. That attaches the rental agreement, employment contract, and travel itinerary.
2. Leave the flagship prompt, or edit it.
3. Send. The timeline is built from runtime events: agent name, child run, tool name, and completion.
4. Open a row for the child run id and duration.
5. The saved checklist and report stay on the device.
6. Tap Hold, then Send. After the next child commits, the driver waits. The status says Interrupted. Force-quit the app. Relaunch. The banner says nothing is running until you resume. Resume continues the unfinished agents and marks the finished one recovered.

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

## Known limitations

- This repository run did not launch an iOS simulator, an Android emulator, or Cactus on a device. The phone UI is implemented against the shared runtime and Cactus adapter. A device run is still required before the recording.
- Desktop inference is a GGUF through `node-llama-cpp`. The phone model is Cactus `qwen3-0.6b`. They share prompts and tools. They are not the same weights. The 0.6B phone model may not follow the delegation format as reliably as the larger desktop model.
- `--model scripted` is for automated tests. Do not use it in the recording.
- Compressed PDF text is not inflated on device. Attach text or Markdown, or a PDF whose text operators are stored uncompressed.
- Telemetry is off unless the app passes `telemetry`. This example does not.
- The Hold control pauses the live driver so a force-quit can be timed. While the process is gone, the runtime is not executing. The next launch only continues after Resume.
