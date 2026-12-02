# Local agent delegation

ABI 5 adds durable delegation from one on-device agent to another. SQLite schema version stays 3. Protocol version stays 1. Telemetry version stays 1.

Remote A2A delegation is unchanged. A local child is not a remote agent and it is not a tool call.

## What is stored

The parent model sees each child in its tool list with `delegation: true`. The runtime routes that call to execution target `agent`. The step key starts with `agent-`.

Before the host is asked to drive the child, the core writes a running parent step. The descriptor holds the child agent name, version, invocation id, child run id, and depth. The task arguments stay on the step input. They are not copied into the event journal.

The child is an ordinary workflow run. Its input records the parent run, parent step, invocation id, depth, and the task message. The host resumes that run with the child agent's own instructions, tools, and model. One shared model instance is an application choice. The runtime does not load a model.

`larkx_run_submit_local_agent` takes no result body. The core reads the child run's terminal output and commits the parent step. The host cannot substitute a different result.

## Recovery

Opening the database does not execute anything. The next `drive` does.

If this process has not issued the open attempt and the child run is already terminal, the core commits the parent step and does not return a local-agent request. `STEP_COMPLETED` for that step carries `recovered: true`, the child run id, the invocation id, and the delegated agent name. The child is not driven again.

If the child is unfinished, the same child run id is returned. `resumed` is true when that run had already left `CREATED`.

If this process already issued the attempt, the request is returned again so the host can submit. The step is not committed twice.

## Events

`AGENT_*` names are not part of protocol version 1, and telemetry version 1 has a closed event list. Lifecycle stays on `STEP_STARTED` and `STEP_COMPLETED`.

`kind` is `agent`. The local journal may also include `delegatedAgent`, `childRunId`, `invocationId`, `depth`, `status`, and `recovered`. The telemetry allowlist does not export those extra fields. Prompts, tool arguments, and model text stay off the event.

## Limits and effects

The root run is depth 0. A child deeper than 4 is rejected. A run that has already started 32 local delegations is rejected. A child whose name is already on the ancestor chain is rejected, including self-delegation. A rejected delegation completes on the `agent-` step as a failed call with execution target `local`, so replay does not start a second child.

The parent step's effect class is `idempotent`. That means the same invocation id and child run are reused. It does not make the child's tools exactly-once. Those tools keep their own effect classes.

## Registration

`larkx_local_agent_spec` is appended to `larkx_agent_spec`. A zeroed version-4 spec still registers. A null list with a positive count fails registration instead of dropping the children. The child agent must be registered before the delegation runs. It does not have to be registered before the parent.

Agent names use the workflow grammar, so they cannot collide with tool names.

## Host

`localAgent(agent, { description, schema })` and `createAgent({ agents })` are the public registration surface. Host events `agent-requested` and `agent-committed` carry `childRunId`, `invocationId`, and `resumed`. Cancelling the parent cancels the in-flight child run.

`runtime.holdExecution` can pause the driver at an event boundary for a recording. The run does not advance while that hold is waiting, and a terminated process does not execute.
