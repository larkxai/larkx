# Document Assistant recording

Multiple agents. Any device. No cloud required.

The Document Agent reads `meeting-notes.md` and, when the prompt asks for a checklist, delegates to the Task Agent. The Task Agent copies action lines from that file and saves them on the device. The summary and the checklist come from the model and the file. They are not a canned answer.

A summary-only prompt stays on the Document Agent. The application does not force every request through both agents.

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

`--model` also accepts `qwen3-8b`, `qwen3-4b`, `qwen3-1.7b`, `qwen3-0.6b`, `qwen2.5-1.5b`, `scripted`, or a path to a local GGUF. The phone app selects `qwen3-0.6b` or `qwen3-1.7b`. Neither path calls a cloud model. Official Qwen3-0.6B and Qwen3-1.7B GGUF repos publish Q8_0. The Q4_K_M files used here are the bartowski conversions of those models. A desktop GGUF result is not a Cactus or phone result.

The CLI loads the selected file once, before the first agent runs, and reuses it for every agent. It disposes the model when the process exits. A completion does not load the file again and does not download anything. Disconnect the Mac after the file is on disk.

Each root run stores an immutable copy of its attachments beside the database, in `<database>.snapshots`. Resume reads that copy. Changing or deleting the original files does not change a run that already started.

```bash
pnpm demo:documents -- \
  --file examples/document-agent/shared/fixtures/meeting-notes.md \
  --prompt "Summarize this document and create a checklist."
```

Interactive chat and recovery:

```bash
pnpm demo:documents -- --interactive
pnpm demo:documents -- --resume <runId>
```

`--interrupt-after task-agent` stops the process with `SIGKILL` after the Task Agent result is committed and before the Document Agent finishes. Start the same command with `--resume` and the same `--database`. The Task Agent is shown as recovered and is not driven again. The saved checklist is not written a second time.

## iOS

From the repository root, after `pnpm install` and `pnpm --filter @larkxai/react-native build`:

```bash
cd examples/document-agent/react-native
pnpm exec expo run:ios --device
```

This is a development build. Expo Go cannot load the native runtime or Cactus. The app downloads the selected Cactus model when the device is online, then initializes one model and keeps it for later messages. Send stays disabled until the header says the local model is ready. A later send does not download the model, including when the device is offline. The model is released when the app unloads.

The phone shows `qwen3-0.6b` and `qwen3-1.7b` in the composer. The app does not substitute a scripted sequence or a cloud model.

## Android

From the same root install:

```bash
cd examples/document-agent/react-native
pnpm exec expo run:android --device
```

Use the same model download and airplane-mode order as iOS.

## In the app

1. Tap Example. That attaches `meeting-notes.md` and fills "Summarize this document and create a checklist."
2. Edit the prompt if you want a summary only. A summary-only request does not start the Task Agent.
3. Send. The timeline is built from runtime events for the Document Agent and, when delegated, the Task Agent.
4. Open a row for the child run id and duration.
5. Tap the saved checklist to open it. It stays on the device.
6. Tap Hold before sending a checklist request. After the Task Agent commits, the driver waits. Force-quit the app. Relaunch. The conversation, attachment names, and timeline are still there. The banner says nothing is running until you resume. Resume continues the Document Agent and reuses the committed Task Agent result.
7. Attach also opens the system file picker for text, Markdown, and text-based PDF. A PDF the device cannot extract shows the error in the header and does not leave the app.

## Airplane mode

Download or copy the model first. Enable airplane mode on the phones and disconnect the Mac. Send the same prompt with the same meeting notes. The header shows Offline when the platform reports no connection. The CLI prints the machine's actual route status and that the run does not use the network. The run uses the local model, the local database, and the local files.

A scripted test run is labeled `Inference: Scripted` and is not the recording.

## 30–60 second storyboard

1. Show the iPhone, the Android phone, and the macOS Terminal together.
2. Enable airplane mode on both phones and disconnect the Mac.
3. Attach `meeting-notes.md` on all three. On the phones, tap Example.
4. Submit "Summarize this document and create a checklist."
5. Show the Document Agent reading the file and delegating to the Task Agent. These lines come from the live runtime.
6. Show the short meeting summary and the saved checklist.
7. Optional: on one phone, arm Hold, force-quit after the Task Agent commits, reopen, and resume the same run.
8. End on: Multiple agents. Any device. No cloud required.

Use the real execution. If a model takes longer than the cut, say that the footage is time-compressed. Do not replace the model output with a prepared answer.

## Physical-device recording

1. Build and install with the iOS or Android command above. Expo Go cannot load the runtime.
2. Open the app while the phone is online. Wait until the header says the local model is ready. Send stays disabled until then.
3. Turn on airplane mode. Confirm the header says Offline.
4. Tap Example. The meeting notes appear on the composer.
5. Send the flagship prompt. The timeline names come from runtime events.
6. To record recovery, tap Hold. After the Task Agent commits, force-quit the app. Relaunch. Resume continues the Document Agent and marks the Task Agent recovered.
7. Tap the saved checklist to open it.

Physical iOS and Android runs are still required before calling the demo recording-ready. This environment did not launch a device, a simulator, or Cactus.

## Simplified scenario measurements

These runs use `meeting-notes.md` on this Linux machine through `node-llama-cpp` 3.22.4, CPU only. They are not Cactus runs and they are not phone runs. Peak memory is process `VmHWM`.

Qwen3-4B and Qwen3-8B completed the checklist prompt. The saved items were the five action lines from the file. The GGUF adapter closes a truncated JSON object and, if the object is still invalid, uses the `text` strings the model already wrote. It does not insert a prepared checklist. A second identical save in the same output directory is not written again.

The tested local models also delegated on "Summarize this document." The application does not force that call. The scripted test model does not.

| Model             | Prompt                                    | Result                                                                                                                                                                                                                      | Duration      | Peak VmHWM | Model steps |
| ----------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ---------- | ----------- |
| Qwen3-0.6B Q4_K_M | Checklist, two attempts, and summary      | Failed. The reply was `{"message":null,"finish":"tool_calls"}` with no calls.                                                                                                                                               | 4s, 4s, 4s    | 1.4 GB     | 1           |
| Qwen3-1.7B Q4_K_M | Checklist, four attempts, and summary     | Failed. It repeated `list_documents` or copied its own instructions into `save_checklist`. The tool rejected those items.                                                                                                   | 32s to 1m33s  | 2.8 GB     | —           |
| Qwen3-4B Q4_K_M   | Checklist, after the JSON repair          | Completed twice. One wrote the five lines and a meeting summary in 2m21s, then saved two identical files. The next wrote one file in 2m18s. Its final message said the checklist was saved and did not restate the meeting. | 2m21s, 2m18s  | 5.6 GB     | 8           |
| Qwen3-4B Q4_K_M   | Summary only                              | Completed in 2m31s and still delegated. The message summarized the launch and listed the five lines.                                                                                                                        | 2m31s         | 5.6 GB     | —           |
| Qwen3-4B Q4_K_M   | SIGKILL after the Task Agent, then resume | Exit 137 at 66s. Resume completed in 76s, printed Task Agent Recovered, left that child at 3 steps and the original `updated_at`, and kept one checklist file. The model then started a second Task Agent.                  | 66s, then 76s | 5.6 GB     | —           |
| Qwen3-8B Q4_K_M   | Checklist                                 | Completed in 5m06s. Two Task Agent runs, one checklist file, all five lines, and a summary that includes the launch, the dates, and the landing-page priority.                                                              | 5m06s         | 9.5 GB     | 9           |
| Qwen3-8B Q4_K_M   | Summary only                              | Completed in 2m40s. It still delegated once, saved one checklist, and the message quoted the meeting.                                                                                                                       | 2m40s         | 9.5 GB     | 6           |

Qwen3-0.6B Q4_K_M is the bartowski conversion. The official Qwen GGUF repo for that size publishes Q8_0 only. Qwen3-1.7B Q4_K_M is also the bartowski conversion. Neither desktop file says anything about Cactus on a phone.

The smallest model that completed this scenario here is Qwen3-4B. Qwen3-8B produced the fuller final message. Neither followed the summary-only instruction. Qwen3-0.6B and Qwen3-1.7B did not complete it.

## Advanced financial reference

The earlier five-agent scenario used the rental agreement and the employment contract. Those fixtures and the derivation helpers remain for reference. They are not the default demo.

- On this Linux machine, Qwen3-8B Q4_K_M completed that scenario twice without interruption. Both runs read both documents, selected all four specialists, and finished with rent €1,200, deposit €2,400, salary €3,500, monthly remainder €2,300, and the December 10, 2026 deposit 26 days before the January 5, 2027 salary. The first `calculate_budget` arguments were rejected. The tool returned the totals computed from the files. The first report was rejected for an invented $1,500 and was replaced by the document plan. Durations were 18m54s and 18m14s. Recorded peak memory was 6.2 GB and 10.1 GB VmHWM.
- A third Qwen3-8B run was `SIGKILL`ed after the document agent committed (`--interrupt-after document-agent`, exit 137). Resume printed Document Agent Recovered, left that child at its original step count, saved one checklist, and completed the same answer. Resume took 13m46s and peaked at 9.6 GB VmHWM.
- One Qwen3-4B Q4_K_M run completed the orchestrator in 17m09s and peaked at 3.9 GB VmHWM. The final message was tool JSON, including `daysBeforeIncome`.
- One Qwen3-1.7B Q4_K_M run failed in 2m52s and peaked at 3.2 GB VmHWM. Nothing was saved.
- Qwen2.5-1.5B attempts did not finish that analysis. That file is still selectable. It is not the measured baseline.

The replacement of a rejected report with a precomputed plan belonged to that earlier scenario. The meeting-notes checklist tool rejects an item that is not in the snapshot and does not substitute a prepared checklist.

## Known limitations

- Desktop inference is a GGUF through `node-llama-cpp` 3.22.4. The phone models are Cactus `qwen3-0.6b` and `qwen3-1.7b`. They share agent definitions. They are not the same weights or the same runtime adapter.
- `--model scripted` is for automated tests. Do not use it in the recording.
- Compressed PDF text is not inflated on device. Attach text or Markdown, or a PDF whose text operators are stored uncompressed.
- Telemetry is off unless the app passes `telemetry`. This example does not.
- The Hold control pauses the live driver so a force-quit can be timed. While the process is gone, the runtime is not executing. The next launch only continues after Resume.
