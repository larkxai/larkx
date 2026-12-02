# Agents

An agent is a named, versioned definition: instructions, a model, and tools. The C++ runtime stores each model decision and each tool result as a step. The host does not choose the step key.

Register the definition again after a process restart before resuming a run. The name and version must match the stored run. A different model id than the one stored on a committed decision is rejected.

`defineTool` records the effect class:

- `pure` and `idempotent` interrupted calls may run again.
- `idempotent` retries keep the operation id the runtime assigned.
- `non-idempotent` interrupted calls block the run until `reconcile`.

The label is not a proof. An idempotent tool still has to use the operation id.

A local child agent is a separate run. The parent step uses execution target `agent` and request kind `LARKX_REQUEST_LOCAL_AGENT`. The host drives the child, then submits with no result body. The core copies the child run's stored output. See [local-agents.md](local-agents.md).

LarkX is this on-device agent runtime. It does not offer a general server workflow function, caller-supplied step keys, or a second loop.

## Product boundary

Build the on-device execution path: durable runs, the mobile lifecycle, offline operation, embedded SQLite, native tools, and coordination with a remote task. Integrate local inference, server-side agent frameworks, cloud models, and external tools. Adopt A2A for agent-to-agent communication when that work starts. Leave remote-agent hosting, model training, and a general-purpose server workflow engine out of this repository. The same table is in [AGENTS.md](../../AGENTS.md).
