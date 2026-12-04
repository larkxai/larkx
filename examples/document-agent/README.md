# Document Assistant

Two on-device agents share one LarkX runtime and one local model. The Document Agent reads the attachment and decides whether a checklist is needed. When it is, the Task Agent is a durable child run that saves the checklist. Delegation is native local-agent execution, not an application tool and not a cloud request.

Shared definitions live in `shared/`. The CLI and the React Native app both register those definitions.

```bash
pnpm demo:documents -- \
  --file examples/document-agent/shared/fixtures/meeting-notes.md \
  --prompt "Summarize this document and create a checklist."
```

`--model scripted` is a deterministic policy for tests. It is not local inference. Omit it and the CLI loads Qwen3-8B Q4_K_M from `~/.larkx/document-agent/models/`. `--model` also accepts `qwen3-8b`, `qwen3-4b`, `qwen3-1.7b`, `qwen3-0.6b`, `qwen2.5-1.5b`, or a GGUF path. If the file is missing, the run stops. It does not call a cloud model. `pnpm demo:documents -- --prepare-model` prints the download lines.

The default phone and recording fixture is `meeting-notes.md`. The rental agreement, employment contract, and travel itinerary stay in `shared/fixtures/` as the earlier financial reference. They are not attached by the example button.

Each run keeps an immutable snapshot of the attachments it started with. A missing or corrupt snapshot fails the run. Resume reads that snapshot after the files change or disappear.

The phone app imports the same agents. It prepares one Cactus model, `qwen3-0.6b` or `qwen3-1.7b`, before the first message. See `DEMO.md` for device setup, airplane mode, and recovery.
