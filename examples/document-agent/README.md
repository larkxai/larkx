# Document Assistant

Five on-device agents share one LarkX runtime and one local model. The orchestrator delegates to the document, financial, deadline, and action-plan agents. Delegation is a child run in the C++ runtime, not a tool call and not a cloud request.

Shared definitions live in `shared/`. The CLI and the React Native app both register those definitions.

```bash
pnpm demo:documents -- --examples --model scripted --prompt "Analyze these documents. Identify my financial obligations, important deadlines and potential conflicts. Create and save a prioritized action plan."
```

`--model scripted` is a deterministic policy for tests. It is not local inference. Omit it and the CLI loads Qwen3-8B Q4_K_M from `~/.larkx/document-agent/models/`. `--model` also accepts `qwen3-8b`, `qwen3-4b`, `qwen3-1.7b`, `qwen2.5-1.5b`, or a GGUF path. If the file is missing, the run stops. It does not call a cloud model. `pnpm demo:documents -- --prepare-model` prints the download lines.

Each run keeps an immutable snapshot of the attachments it started with. A missing or corrupt snapshot fails the run. Resume reads that snapshot after the files change or disappear.

The phone app imports the same agents. It prepares one Cactus model, `qwen3-0.6b` or `qwen3-1.7b`, before the first message. See `DEMO.md` for device setup, airplane mode, and recovery.
