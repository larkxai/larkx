# Document Assistant

Five on-device agents share one LarkX runtime and one local model. The orchestrator delegates to the document, financial, deadline, and action-plan agents. Delegation is a child run in the C++ runtime, not a tool call and not a cloud request.

Shared definitions live in `shared/`. The CLI and the React Native app both register those definitions.

```bash
pnpm demo:documents -- --examples --model scripted --prompt "Analyze these documents. Identify my financial obligations, important deadlines and potential conflicts. Create and save a prioritized action plan."
```

`--model scripted` is a deterministic policy for tests. It is not local inference. Omit it, prepare a GGUF, and the CLI uses that file. If the file is missing, the run stops. It does not call a cloud model.

The phone app imports the same agents and uses Cactus `qwen3-0.6b`. See `DEMO.md` for device setup, airplane mode, and recovery.
