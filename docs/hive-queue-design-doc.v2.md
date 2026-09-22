# Hive Queue — Language-Agnostic Design Document (v2)

## Purpose

This document describes the design of a minimal asynchronous task queue
for delegating work to named worker functions. Tasks are routed to
workers by string ID, workers may enqueue new tasks for other workers,
and each worker explicitly continues or halts processing through a
continuation-passing contract. It captures the behavior, contracts, and
error semantics without reference to any specific language runtime.

This is the second version of the design. It supersedes v1 in full and
adds an optional **concurrent** processing setting under which the
queue dispatches tasks on arrival and may have more than one task in
flight at a time. With the setting disabled (the default), behavior is
identical to v1.

---

## API Contract Table

This table defines what a conforming reimplementation must include.
Everything listed here is required, and nothing unlisted should be
implemented.

### Required — Queue

| Method | Description |
|--------|-------------|
| `init` (static factory) | Create a queue instance from an optional config |
| Constructor | Create a queue instance from an optional config |
| `worker` | Bind a worker ID to an asynchronous worker function |
| `send` | Enqueue a task addressed to a registered worker |
| `onHalt` | Set the halt handler called when the queue stops |
| `halt` | Deactivate the queue and invoke the halt handler |
| `start` | Activate the queue, enqueue an initial task, and begin processing |
| `nextTask` | Process the next pending task if the queue is active |
| `defaultHaltingFunction` (static) | Halt handler used when none is configured |

### Required — Worker Context

Each worker function receives a single context structure when invoked
(see Worker Contract below). Every field is required:

| Field | Description |
|-------|-------------|
| `task` | The task the worker is operating on |
| `send` | Task-scoped delegation: enqueue a task to another worker |
| `done` | Task-scoped continuation: mark this task complete and continue the queue |
| `halt` | Task-scoped halt: mark this task complete and stop the queue |
| `getEnv` | Read the queue's shared environment |
| `setEnv` | Replace the shared environment via an updater function |

### Required — Error Class

| Member | Description |
|--------|-------------|
| Constructor | Create an error from a code, category, and message |
| Per-condition factories (static) | One named constructor per canonical error condition (e.g., `WORKER_ALREADY_BOUND(id)`) |
| `Code` (static) | Constant map from canonical condition name to numeric code |
| `is` (static) | Type guard: whether a value is an instance of this error class |
| `log` | Write the error to standard error, optionally through a custom formatter |

### Compatibility Policy

New language implementations target this design document only. They do
not need to match the JavaScript implementation's historical API
surface. If a method or config key is not in this document, it does not
exist.

---

## Core Concepts

### 1. One Queue Instance Owns All State

A queue instance owns the following state:

- **Worker registry** — a map from worker ID (string) to worker function
- **Task list** — an ordered FIFO list of pending tasks
- **Environment** — a shared value readable and replaceable by every worker
- **Active flag** — whether the queue is currently processing tasks
- **Halt handler** — the function invoked when the queue stops
- **Concurrent flag** — whether concurrent processing is enabled
- **Concurrency limit** — the maximum number of tasks in flight at once
- **In-flight count** — the number of dispatched tasks not yet completed
- **Pump-scheduled flag** — whether a dispatch pass is already pending

The last two are bookkeeping for concurrent processing and are not
part of the config. There is no global state. Two queue instances are
fully independent.

### 2. Workers Control Completion (CPS Contract)

A task is complete when, and only when, its worker calls `done()` or
`halt(value)`. A worker returning without calling either does **not**
complete the task. This holds in both processing settings.

- Exactly one of `done()` or `halt(value)` should end each task
- A completion guard enforces at-most-once completion per task
  (see Task Lifecycle Guards)
- The queue is cooperative: a worker that never completes holds its
  place indefinitely. With concurrency disabled this stalls the queue;
  with concurrency enabled it permanently occupies one in-flight slot.
  Either way this is a defect in the worker, not a queue condition,
  and the queue does not detect or recover from it.

`done()` means the worker is finished with its current task. It is a
completion signal, not a promise that the whole queue has drained.

### 3. What Advances the Queue

**With concurrency disabled**, the queue never advances on its own.
After a worker is invoked with a task, the next task is dispatched only
when that worker calls `done()`. A worker that returns without calling
`done()` or `halt()` leaves the queue idle — active, but not
processing — and a later `send` from outside the queue only enqueues.
Only a manual `nextTask` call resumes an idle queue.

**With concurrency enabled**, the queue is driven by a **pump**: a
deferred dispatch pass that starts pending tasks while the queue is
active, tasks remain, and the in-flight count is below the concurrency
limit. The pump is requested by:

- `start`, after enqueueing the initial task
- `send`, after enqueueing any task, if the queue is active
- `done`, after marking a task complete

A worker returning without completing does not request a pump. A queue
that has gone idle with concurrency enabled is not stuck: the next
`send` wakes it.

### 4. Dispatch Runs on a Fresh Call Stack

All dispatch is deferred through the host's scheduling mechanism (e.g.,
a zero/minimal-delay timer) and never runs on the stack of the code
that requested it. This means:

- Arbitrarily long task chains cannot overflow the call stack
- A worker that calls `send` never has the target worker start inside
  that `send` call; the sender's synchronous section always finishes
  first
- The operation that started processing resolves before the queue
  drains (see `start`)

With concurrency enabled, pump requests **coalesce**: at most one pump
is pending at a time, and a single pump dispatches as many tasks as
free slots allow. Within one pump, tasks are dispatched in FIFO order,
each invoked from the pump's own stack, never from another worker's.

### 5. Ordering Guarantees

Tasks are dispatched in the order they were enqueued (FIFO). This holds
in both settings. **Completion order is unspecified** when concurrency
is enabled: two tasks in flight may complete in either order.

### 6. All Failures Converge on Halt

Any error raised during task processing — a worker throwing, a
delegation to an unknown worker, a lifecycle guard violation — routes
to `halt(error)`. The halt handler is the single exit point for both
normal results and errors, and it must distinguish them (e.g., by
checking whether the received value is an error).

### 7. Halt Ends the Run

`halt` terminates the current run. Every task in flight is considered
terminated with it. The queue cannot stop a worker function that is
already executing, so "terminated" means the worker's further effect
on the queue is void:

- Its later `done()` decrements the in-flight count and requests a
  pump, which does nothing on an inactive queue
- Its later `halt()` is a no-op, because the queue is already inactive
- Its later `send()` still enqueues, because `send` does not check the
  active flag; the task is pending for the next run

A subsequent `start` begins a new run with a fresh in-flight count of
zero. Workers orphaned by the previous run may still be executing, and
their later completions are clamped so they cannot drive the count
below zero.

### 8. Coordination Through a Shared Environment

Workers do not return values to each other. They coordinate by passing
`data` on tasks and through the queue's shared environment, accessed
via two task-scoped accessors: `getEnv()` reads the current
environment, and `setEnv(updater)` replaces it with the result of
applying an updater function to the current value. A replacement made
by one worker is visible to every worker invoked afterward. The
environment may be any value except a function (see Validation Rules).

`setEnv` is atomic per call: the read, the updater, and the write
happen synchronously with no interleaving. When concurrency is enabled,
a worker that reads the environment, awaits, and then writes a value
derived from that read is racing with other in-flight workers. The
contract for safe read-modify-write is to perform it entirely inside
the updater passed to `setEnv`. The queue provides no locking or
versioning beyond this.

---

## Data Structures

**Task**: `{ from: senderID, to: string, data: any }`

- `from` — who enqueued the task: a worker ID (string) or the
  distinguished **caller sentinel** (see below)
- `to` — the worker ID the task is addressed to
- `data` — the payload; any value, including null

**Caller sentinel**: a distinguished value, distinct from every
possible string, denoting that a task was enqueued directly by the
queue's caller rather than by a worker (e.g., a symbol, a singleton
object, or a tagged union variant — whatever the host language uses
for a unique non-string marker). String comparison must never confuse
a worker ID with the caller sentinel.

**Config**:
`{ workers?: map, tasks?: list, env?: any, isActive?: bool, onHalt?: function, concurrent?: bool, concurrency?: int }`

All fields optional. Defaults: empty worker map, empty task list, an
empty structure as the environment, inactive, default halt handler,
concurrency disabled, concurrency limit of one. The environment may be
any value except a function. The concurrency limit must be a positive
integer, and may exceed one only when `concurrent` is true (see
Validation Rules).

**Worker function**: `workerFn(context) -> void` — asynchronous; the
context structure is defined in the Worker Contract section.

**Halt handler**: `haltFn(value) -> void` — asynchronous; receives the
value passed to `halt`, which is an error when the queue halted due to
failure.

**Queue error**: `{ name: string, code: int, category: string, message: string }`
— an instance of the queue's error class, which extends the host's
native error type so generic error handling treats it as an ordinary
error. `code` and `category` identify the canonical condition (see
Error System).

---

## Detailed Method Specifications

### `init(config?) -> queue` (static factory)

Creates and returns a new queue instance, defaulting the config to an
empty structure when omitted. This is the chainable entry point.

### Constructor: `new(config?) -> queue`

Creates a queue from an optional config structure:

1. If `env` is present and is a function, raise `INVALID_ENV`
2. If `concurrency` is present and is not a positive integer, raise
   `INVALID_CONCURRENCY`
3. If `concurrent` is false (or absent) and `concurrency` is greater
   than one, raise `INVALID_CONCURRENCY`
4. Each missing config field takes its default (see Data Structures)
5. The in-flight count starts at zero and no pump is scheduled

Provided `workers`, `tasks`, and `env` are adopted by reference, not
copied.

Edge cases:

- Initial `tasks` supplied via config are **not** validated against the
  worker registry at construction time. Validation happens only in
  `send`. A pre-seeded task addressed to an unregistered worker
  surfaces as an error at processing time (see `nextTask`).
- `isActive: true` in config allows driving the queue manually with
  `nextTask` without calling `start`.
- `isActive: true` together with `concurrent: true` means the first
  `send` will request a pump, since the queue is already active.
- `concurrency: 1` with `concurrent` false is accepted. It is the
  default value restated, and rejecting it would fail a config for no
  observable reason.

### `worker(id, fn) -> self`

Binds a worker ID to an asynchronous worker function. Chainable.

Behavior:

1. If `id` is already bound in the registry, raise
   `WORKER_ALREADY_BOUND`
2. Otherwise bind `id -> fn` and return the queue

Rebinding is not supported — there is no unbind or overwrite path.

### `send({from?, to, data}) -> self`

Enqueues a task. Chainable. This is the only enqueue path; `start` and
the worker-context `send` both delegate to it.

Parameters:

- `from?` — sender ID; when omitted, defaults to the caller sentinel
- `to` — receiving worker ID
- `data` — payload; any value

Behavior:

1. If `from` is a worker ID (a string) and it is not in the registry,
   raise `UNKNOWN_SENDER`. The caller sentinel is exempt from this
   check.
2. If `to` is not in the registry, raise `UNKNOWN_RECEIVER`
3. Append `{from, to, data}` to the end of the task list (FIFO)
4. If concurrency is enabled and the queue is active, request a pump
   (see Pump)

Errors raised by a direct `send` call (from the queue's caller)
propagate to that caller; they do not halt the queue. A pump is
requested only after a successful append. `send` never checks the
active flag before appending: a task sent to an inactive queue is
pending for the next run.

### `onHalt(fn) -> self`

Replaces the queue's halt handler. Chainable. The last handler set
wins; there is no handler chaining.

### `halt(value) -> void` (asynchronous)

Stops the queue:

1. If the queue is inactive, do nothing and return
2. Set the active flag to false
3. Invoke the halt handler with `value` and wait for it to finish
4. If the halt handler throws, raise `HALT_HANDLER_FAILED` carrying
   the handler's error as its cause

`halt` may be called externally (by the queue's caller) or internally
(by the error path or a worker's task-scoped `halt`). It does not clear
the task list — pending tasks remain queued but are not processed while
the queue is inactive. It does not reset the in-flight count; that
happens on the next `start` (see Core Concept 7). A pump that was
already scheduled when `halt` ran still fires, finds the queue
inactive, and dispatches nothing. A `HALT_HANDLER_FAILED` error is
never routed back to the halt handler (that handler already failed);
it propagates out of `halt` to whoever invoked it (see Error Routing).

### `start({to, data}) -> void` (asynchronous)

Activates the queue and begins processing:

1. If the queue is already active, do nothing and return
2. Set the active flag to true
3. Reset the in-flight count to zero
4. Enqueue `{from: caller sentinel, to, data}` via `send`; if this
   raises (e.g., `UNKNOWN_RECEIVER`), route the error to `halt` and
   return — the queue deactivates, the halt handler receives the
   error, and the start operation completes without rejecting
5. **Concurrency disabled**: process the next task via `nextTask` and
   wait for it
6. **Concurrency enabled**: request a pump and return. Because `send`
   in step 4 already requested one, this step is satisfied by that
   request; the operation resolves as soon as the pump is scheduled

Edge cases:

- Because a failed initial `send` is routed to `halt` (step 4), the
  queue is inactive again afterward and may be started again with a
  corrected task.
- The operation returned by `start` represents starting task
  processing, never draining it. With concurrency disabled it
  completes when the first processed task's worker function returns.
  With concurrency enabled it completes once the first pump is
  scheduled, before any worker has run. In both settings, anything
  that needs to know when work finished must use the halt handler.
- A halted queue may be started again. Pending tasks are preserved
  across halt and restart. Workers orphaned by the previous run may
  still be executing (see Core Concept 7).

### `nextTask() -> void` (asynchronous)

Processes at most one pending task:

1. If the queue is inactive, do nothing and return
2. If the task list is empty, do nothing and return
3. Remove the first task from the list (FIFO)
4. Look up the task's `to` worker in the registry
5. Create a fresh completion guard for this task (see Task Lifecycle
   Guards)
6. Increment the in-flight count
7. Invoke the worker with the worker context and wait for it

`nextTask` does not consult the concurrency limit. It is the primitive
that dispatches one task; the pump is what enforces the limit by
deciding how many times to call it. A manual `nextTask` call with
concurrency enabled therefore dispatches regardless of how many tasks
are already in flight, and the dispatched task counts against the
limit like any other.

Any error raised while processing — including an error thrown by the
worker function itself — is trapped and routed to `halt(error)`. If
the queue is still active, it deactivates and the halt handler
receives the error as its value. If the queue is already inactive
(the halt handler has already fired for this run), the `halt` call is
a no-op and the trapped error is discarded. If the halt handler
itself fails while receiving a trapped error, the resulting
`HALT_HANDLER_FAILED` propagates out of `nextTask` — rejecting the
awaited `start` or `nextTask` operation, or surfacing through the
host's unhandled-error mechanism when raised from a scheduled
continuation or a pump.

Steps 3–4 include defensive checks. A removed task that is unexpectedly
missing raises `INVALID_TASK` into the same `halt(error)` path. A
pre-seeded task addressed to an unregistered worker (see Constructor)
halts the queue through this path as `UNKNOWN_RECEIVER`.

### Pump (internal, concurrency enabled only)

The pump is not part of the public API. It is the dispatch loop that
concurrent processing runs on, and its behavior is contractual because
it is observable through ordering and timing.

**Requesting a pump:**

1. If concurrency is disabled, do nothing
2. If a pump is already scheduled, do nothing
3. Mark a pump as scheduled and defer the dispatch pass through the
   host's scheduling mechanism (the same one used for continuation)

**Dispatch pass:**

1. Clear the pump-scheduled flag
2. While the queue is active, the task list is not empty, and the
   in-flight count is below the concurrency limit: dispatch one task
   via `nextTask` without waiting for it
3. Return

Because the flag is cleared before dispatching, a `send` made by a
worker during the pass schedules a fresh pump for a later turn rather
than being lost. Because `nextTask` is not awaited inside the loop,
one slow worker does not delay the dispatch of the others in the same
pass.

### Worker Contract

When a worker is invoked, it receives a single context structure:

```
{
  task:   task,
  send:   (id, value) -> void       (asynchronous),
  done:   () -> void                (asynchronous),
  halt:   (value) -> void           (asynchronous),
  getEnv: () -> env                 (synchronous),
  setEnv: ((env) -> env) -> void    (synchronous)
}
```

**`task`** — the task being processed. `task.from` is the caller
sentinel when the task came from `start` or a direct `send`, and the
sending worker's ID when it came from another worker.

**`send(id, value)`** — enqueues `{from: <this task's worker ID>, to:
id, data: value}` via the queue's `send`. Errors here never propagate
into the worker: if the task is already complete (`SEND_AFTER_DONE`)
or `id` is unregistered (`UNKNOWN_RECEIVER`), the failure is routed
to `halt` — the queue stops and the halt handler receives the error.
The worker's `send` resolves normally either way; statements after a
failed `send` still run, but against a stopped queue they are inert.
If the queue is already inactive when the failure occurs (e.g., a
`send` after a successful `halt`), the `halt` routing is a no-op and
the failure is discarded. With concurrency enabled, a successful
task-scoped `send` requests a pump like any other `send`.

**`done()`** — completes the task and continues the queue:

1. If the task is already complete, raise `DONE_AFTER_DONE` **into the
   worker** (this error is not trapped by `done` itself; if the worker
   doesn't catch it, it propagates out of the worker and halts the
   queue with the error)
2. Mark the task complete
3. Decrement the in-flight count, clamping at zero
4. **Concurrency disabled**: schedule `nextTask` asynchronously on a
   fresh call stack
5. **Concurrency enabled**: request a pump

**`halt(value)`** — completes the task and stops the queue:

1. If the task is already complete, raise `HALT_AFTER_DONE` into the
   worker (same propagation as `DONE_AFTER_DONE`)
2. Mark the task complete
3. Decrement the in-flight count, clamping at zero
4. Invoke the queue's `halt(value)` and wait for it

**`getEnv()`** — returns the queue's current shared environment.

1. If the task is already complete, raise `GET_ENV_AFTER_DONE` into
   the worker (same propagation as `DONE_AFTER_DONE`)
2. Return the current environment

**`setEnv(updater)`** — replaces the shared environment:

1. If the task is already complete, raise `SET_ENV_AFTER_DONE` into
   the worker (same propagation as `DONE_AFTER_DONE`)
2. Apply `updater` to the current environment
3. If the updater returns a function, raise `INVALID_ENV` into the
   worker
4. Store the updater's return value as the new environment

The updater receives the current environment and must return the next
environment. `setEnv` is synchronous — the replacement is complete
before the next statement in the worker runs, and no other worker can
observe or modify the environment between the read and the write.
Object and array environment values are passed by reference to both
`getEnv` and the `setEnv` updater; workers should treat received
environment values as read-only and replace state through `setEnv`.
With concurrency enabled, a worker that replaces the environment with
a fresh structure must carry forward the fields it does not own, or it
will discard concurrent replacements made by other workers.

### `defaultHaltingFunction(value) -> void` (static, asynchronous)

The halt handler used when the config provides none: writes `value` to
the host's standard output/logging mechanism. Exists so an unconfigured
queue surfaces its final value or error somewhere visible rather than
swallowing it.

### Error Class

Every canonical error condition is raised as an instance of a single
error class that extends the host's native error type.

**Constructor**: `new(code, category, message, options?) -> error` —
constructs an error carrying a numeric `code`, a `category`
identifier, and a human-readable `message`. `options?` follows the
host's native error-options convention (e.g., cause chaining) where
one exists.

**Per-condition factories (static)** — one named constructor per
canonical condition, returning an error with that condition's code and
category:

```
WORKER_ALREADY_BOUND(id)   -> error
UNKNOWN_SENDER(id)         -> error
UNKNOWN_RECEIVER(id)       -> error
SEND_AFTER_DONE()          -> error
DONE_AFTER_DONE()          -> error
HALT_AFTER_DONE()          -> error
SET_ENV_AFTER_DONE()       -> error
GET_ENV_AFTER_DONE()       -> error
INVALID_ENV()              -> error
HALT_HANDLER_FAILED(cause) -> error
INVALID_CONCURRENCY()      -> error
INVALID_TASK()             -> error
```

The registration and routing factories take the offending worker ID
and include it in the message. `HALT_HANDLER_FAILED` takes the halt
handler's error and chains it as the new error's cause.

**`Code` (static)**: a constant map from canonical condition name to
numeric code, usable for lookups without constructing an error.

**`is(value) -> bool` (static)**: returns true when `value` is an
instance of the error class, false for every other value. This is the
sanctioned way for a halt handler to distinguish an error from a
normal halt value.

**`log(formatter?) -> void`**: writes the error to the host's standard
error/logging mechanism. Without a formatter, the output is
`[category:code] message`. A formatter has the signature
`formatter(message, code, category) -> string`, and its return value
is written instead.

---

## Validation Rules

### Environment Validation

Rule: the config's `env` value and every value returned by a `setEnv`
updater must not be a function. Any other value — structures, lists,
primitives, null — is accepted.

Output: the value becomes the queue's shared environment.

Error: `INVALID_ENV`

### Concurrency Validation

Rule: the config's `concurrency` value, when present, must be an
integer greater than or equal to one. When `concurrent` is false or
absent, it must additionally be exactly one.

Output: the value becomes the queue's concurrency limit.

Error: `INVALID_CONCURRENCY`

### Worker Registration

Rule: the worker ID must not already be bound in the registry.

Output: the ID is bound to the worker function.

Error: `WORKER_ALREADY_BOUND`

### Sender Validation

Rule: if `from` is a worker ID (a string), it must be bound in the
registry. The caller sentinel always passes.

Output: the task is accepted with the given `from`.

Error: `UNKNOWN_SENDER`

### Receiver Validation

Rule: `to` must be bound in the registry.

Output: the task is appended to the task list.

Error: `UNKNOWN_RECEIVER`

### Task Lifecycle Guards

Rule: each task has a completion guard, created when the worker is
invoked and set by the first `done()` or `halt()` call. Once set,
task-scoped operations are rejected:

| Operation after completion | Error | Routing |
|----------------------------|-------|---------|
| `send` | `SEND_AFTER_DONE` | Queue halts with the error (discarded if the queue is already inactive) |
| `done` | `DONE_AFTER_DONE` | Raised into the worker; halts the queue if uncaught |
| `halt` | `HALT_AFTER_DONE` | Raised into the worker; halts the queue if uncaught |
| `getEnv` | `GET_ENV_AFTER_DONE` | Raised into the worker; halts the queue if uncaught |
| `setEnv` | `SET_ENV_AFTER_DONE` | Raised into the worker; halts the queue if uncaught |

Output: the first `done()` or `halt()` proceeds normally; every
subsequent guarded task-scoped call is rejected. The guards are
identical in both processing settings.

---

## Error System

The design defines the following canonical error conditions. Every
conforming implementation must raise a distinguishable error for each
condition; the canonical name identifies the condition across
languages.

| Type | Code | Category |
|------|------|----------|
| `WORKER_ALREADY_BOUND` | 1000 | Registration (1xxx) |
| `UNKNOWN_SENDER` | 2000 | Routing (2xxx) |
| `UNKNOWN_RECEIVER` | 2001 | Routing (2xxx) |
| `SEND_AFTER_DONE` | 3000 | Lifecycle (3xxx) |
| `DONE_AFTER_DONE` | 3001 | Lifecycle (3xxx) |
| `HALT_AFTER_DONE` | 3002 | Lifecycle (3xxx) |
| `SET_ENV_AFTER_DONE` | 3003 | Lifecycle (3xxx) |
| `GET_ENV_AFTER_DONE` | 3004 | Lifecycle (3xxx) |
| `INVALID_ENV` | 4000 | Configuration (4xxx) |
| `HALT_HANDLER_FAILED` | 4001 | Configuration (4xxx) |
| `INVALID_CONCURRENCY` | 4002 | Configuration (4xxx) |
| `INVALID_TASK` | 5000 | Internal (5xxx) |

Each condition also carries a lowercase category identifier —
`registration`, `routing`, `lifecycle`, `configuration`, `internal` —
matching its code block above. The identifier is what appears in the
error's `category` field and in `log` output.

### Error Routing

Errors travel one of three paths, and which path applies is part of
the contract:

1. **To the caller** — errors raised by direct calls on the queue
   (the constructor's environment and concurrency validation,
   `worker`, `send`) propagate to whoever made the call. The queue is
   not halted.
2. **To the halt handler** — errors raised while starting or
   processing (the initial `send` inside `start`, worker throws,
   task-scoped `send` failures, uncaught lifecycle guard violations)
   deactivate the queue and are delivered as the halt handler's value.
3. **Out of `halt`** — when the halt handler itself fails, the
   failure is wrapped as `HALT_HANDLER_FAILED` (cause: the handler's
   error) and cannot be routed back to the handler. It propagates out
   of `halt` to whoever invoked it: an external `halt` call rejects
   to its caller; a `halt` invoked by the processing trap or by
   `start`'s send-failure routing propagates out of that operation,
   surfacing through the awaited `start`/`nextTask` call or the
   host's unhandled-error mechanism. A `halt` invoked through a
   worker's task-scoped `halt` raises the wrap into that worker —
   catchable there, but if uncaught, the processing trap's own `halt`
   call no-ops on the now-inactive queue and the wrap is discarded.

The halt handler must be able to distinguish an error value from a
normal result; the error class's `is` guard is the sanctioned check.

### Adaptation Notes

The canonical names, codes, and categories define the *conditions*;
the Error Class section defines the vehicle that carries them. When
porting, the error class should extend the host's native error type so
existing error handling treats queue errors as ordinary errors. Exact
message strings are not part of the contract — conformance tests must
identify conditions by code (or condition name), never by message
text — except that the registration and routing conditions must
include the offending worker ID in the message.

---

## Scope Boundaries

### In Scope

- Worker registration by unique string ID
- FIFO task queuing with sender/receiver validation
- CPS-style worker completion (`done`) and termination (`halt`)
- Per-task at-most-once completion guards
- Shared mutable environment across workers
- Error convergence on the halt handler
- Stack-safe dispatch via asynchronous scheduling
- Restarting a halted queue
- Optional concurrent processing: dispatch on arrival with a
  configurable in-flight limit

### Out of Scope

- **Task priorities or reordering** — the queue is strictly FIFO
- **Worker unbinding or rebinding** — the registry is append-only
- **Task cancellation or timeouts** — a worker that never completes
  holds its slot forever (can be added as a future extension)
- **Environment locking or versioning** — `setEnv` is atomic per
  call; coordination across an await is the worker's responsibility
- **Draining on halt** — halt is immediate; the queue does not wait
  for in-flight workers to finish
- **Persistence or distribution** — the queue is in-memory and
  in-process only
- **Return values from workers** — coordination happens through the
  shared environment and task `data`, never through worker return
  values

---

## Conformance Test Cases

Every section except Concurrency runs with the default config, so it
exercises the concurrency-disabled contract by construction. The
Concurrency section is the only place the setting is enabled.

### Registration

- `queue.worker("a", fn)` — binds; returns the queue (chainable)
- `queue.worker("a", fn)` then `queue.worker("a", fn2)` — rejected,
  `WORKER_ALREADY_BOUND`, raised to the caller

### Direct Send Validation

- `send({to: "unregistered", data: 1})` — rejected,
  `UNKNOWN_RECEIVER`, raised to the caller; queue not halted
- `send({from: "unregistered", to: "a", data: 1})` (with `"a"`
  registered) — rejected, `UNKNOWN_SENDER`, raised to the caller
- `send({to: "a", data: 1})` — accepted; the queued task's `from` is
  the caller sentinel, not any string
- Two sends then processing — tasks are delivered in enqueue order
  (FIFO)

### Start and Basic Processing

- `new queue()` with no config — creates a queue with default state
- `start({to: "a", data: "x"})` with `"a"` registered — worker `"a"`
  is invoked with a context containing `task`, `send`, `done`, `halt`,
  `getEnv`, and `setEnv`; `task.to = "a"`, `task.data = "x"`,
  `task.from` = caller sentinel
- `start({to: "unregistered", data: 1})` — the start operation
  completes without rejecting; the queue halts and the halt handler
  receives an `UNKNOWN_RECEIVER` error; the queue is inactive
  afterward and may be started again with a corrected task
- `start(...)` on an already-active queue — does nothing and does not
  enqueue a new caller task
- Worker calls `halt(42)` — queue deactivates; halt handler receives
  `42`
- `halt(42)` on an inactive queue — does nothing and does not invoke
  the halt handler
- Halted queue with pending tasks, then `start({to: "a", data: 1})` —
  queue becomes active again and resumes processing pending tasks
- No `onHalt` configured, worker calls `halt("v")` — the default halt
  handler writes `"v"` to standard output

### Delegation

- Worker `"a"` calls `send("b", 99)` then `done()` — worker `"b"` is
  subsequently invoked with `task.data = 99`, `task.from = "a"`
- Worker `"a"` calls `send("nope", 1)` (unregistered) — queue halts;
  halt handler receives an `UNKNOWN_RECEIVER` error; the error is not
  raised inside worker `"a"`
- Worker `"a"` calls `send("b", 1)`, then `send("c", 2)`, then
  `done()` — workers `"b"` and `"c"` are invoked in that order (a
  worker may enqueue multiple tasks before completing)
- Chain of N tasks (each worker sends to the next and calls `done()`)
  for large N (e.g., 10,000) — completes without call-stack overflow

### Environment

- Config `env` given as a function — rejected, `INVALID_ENV`, raised
  to the caller at construction time
- Worker calls `setEnv` with an updater that returns a function —
  rejected, `INVALID_ENV`, raised into the worker
- Config `env: {count: 0}`; worker calls
  `setEnv(env -> {count: env.count + 1})` and re-sends to itself until
  `getEnv().count` reaches a threshold, then halts with
  `getEnv().count` — halt handler receives the threshold value
  (replacements are visible across worker invocations)
- Config `env: 5` (a primitive) — accepted; `getEnv()` returns `5`
- Worker calls `setEnv(updater)` then `getEnv()` — the value returned
  by the updater is what `getEnv()` returns (replacement is
  synchronous and immediate)

### Error Class

- `WORKER_ALREADY_BOUND("a")` factory — produces an error with code
  `1000`, category `registration`, and `"a"` in the message
- `INVALID_CONCURRENCY()` factory — produces an error with code
  `4002` and category `configuration`
- `is(queueError)` — true for any error produced by the class;
  false for a native error, a string, null, or any other value
- `error.log()` — writes `[category:code] message` to standard error
  (e.g., `[routing:2001] ...`)
- `error.log(formatter)` — writes the formatter's return value; the
  formatter receives `(message, code, category)`
- `Code` map — `Code.UNKNOWN_RECEIVER` is `2001` without constructing
  an error

### Error Convergence

- Worker throws an error — queue halts; halt handler receives that
  error as its value
- Halt handler receives a queue error after a worker failure —
  `is(value)` is true; after a normal `halt(42)`, `is(value)` is false
- External `halt(1)` with a throwing halt handler — the `halt`
  operation rejects with `HALT_HANDLER_FAILED`; its cause is the
  handler's error
- Worker calls `halt(1)` and the halt handler throws —
  `HALT_HANDLER_FAILED` (cause: the handler's error) is raised into
  the worker, where it can be caught; if uncaught, the processing
  trap's `halt` call no-ops on the inactive queue, the wrap is
  discarded, and the start operation resolves normally
- Worker throws and the halt handler also throws while receiving the
  error — the start operation rejects with `HALT_HANDLER_FAILED`
- `onHalt` set twice — only the last handler is invoked

### Task Lifecycle Guards

- Worker calls `done()` twice — queue halts; halt handler receives a
  `DONE_AFTER_DONE` error (uncaught guard violation converges on halt)
- Worker calls `done()` then `halt(1)` — queue halts with a
  `HALT_AFTER_DONE` error; the halt handler does **not** receive `1`
- Worker calls `done()` then `send("b", 1)` — queue halts; halt
  handler receives a `SEND_AFTER_DONE` error
- Worker calls `done()` then `setEnv(fn)` — queue halts; halt handler
  receives a `SET_ENV_AFTER_DONE` error
- Worker calls `done()` then `getEnv()` — queue halts; halt handler
  receives a `GET_ENV_AFTER_DONE` error
- Worker calls `halt(1)` then `done()` — halt handler first receives
  `1`; the subsequent `done()` raises `DONE_AFTER_DONE` into the
  worker
- `INVALID_TASK` factory and code table entry exist as a defensive
  internal condition. Normal public API use is not expected to force
  a missing task after `nextTask()` has confirmed the task list is not
  empty.

### Idle and Starvation Behavior (concurrency disabled)

- Worker calls `done()` with an empty task list — processing stops
  silently; the halt handler is **not** invoked; the queue remains
  active
- Worker returns without calling `done()` or `halt()` — no further
  task is processed; the halt handler is not invoked
- `nextTask()` on an inactive queue with pending tasks — no task is
  processed
- Manual drive: config `{isActive: true}`, register worker, `send` a
  task, call `nextTask()` — the task is processed without `start`
- Config `{isActive: true, tasks: [{to: "ghost", ...}]}` with no
  `"ghost"` registered, then `nextTask()` — queue halts; halt handler
  receives an `UNKNOWN_RECEIVER` error (the failure occurs during
  processing, so it routes to the halt handler, not the caller)

### Concurrency

Configuration:

- Default config — `concurrent` is false and `concurrency` is one
- Config `{concurrent: true}` — `concurrency` defaults to one
- Config `{concurrency: 1}` with `concurrent` absent — accepted
- Config `{concurrency: 2}` with `concurrent` absent — rejected,
  `INVALID_CONCURRENCY`, raised to the caller at construction time
- Config `{concurrent: true, concurrency: v}` for `v` in zero, a
  negative integer, a non-integer number, not-a-number, and a
  non-numeric value — rejected, `INVALID_CONCURRENCY`, raised to the
  caller at construction time

Dispatch:

- `{concurrent: true}`, worker calls `done()` on an empty list, then a
  direct `send` — the worker is invoked again without any `nextTask`
  call (the queue wakes on arrival)
- Default config, worker calls `done()` on an empty list, then a
  direct `send` — the worker is **not** invoked again (contrast case;
  the task stays pending)
- `{concurrent: true}`, worker `"a"` calls `send("b", 1)` and then
  records a marker before completing — `"b"` is invoked only after
  the marker is recorded (dispatch never runs on the sender's stack)
- `{concurrent: true, concurrency: 2}`, three tasks sent in one
  synchronous section to slow workers — exactly two are in flight
  before any completes; the third is dispatched after one completes
- `{concurrent: true, concurrency: 2}`, tasks to `"a"`, `"b"`, `"c"`
  sent in that order — invocation order is `"a"`, `"b"`, `"c"`
- `{concurrent: true}`, chain of N tasks (each worker sends to the
  next and calls `done()`) for large N — completes without call-stack
  overflow
- `{concurrent: true}`, `start` with a worker that delays before
  completing — the start operation resolves before that worker calls
  `done()`
- `{concurrent: true}`, `start` on an already-active queue — does
  nothing
- `{concurrent: true}`, `start({to: "unregistered", data: 1})` — the
  start operation resolves; the queue halts with `UNKNOWN_RECEIVER`
  and is inactive afterward
- `{isActive: true, concurrent: true}`, direct `send` — the task is
  dispatched without `start` or `nextTask`

Completion:

- `{concurrent: true, concurrency: 2}`, worker `"a"` never completes,
  worker `"b"` completes — a third task is dispatched on the freed
  slot; the halt handler is not invoked
- `{concurrent: true, concurrency: 2}`, two workers that never
  complete — a third task is never dispatched; the halt handler is
  not invoked; the queue remains active
- `{concurrent: true}`, worker returns immediately and calls `done()`
  from a later timer — the next task is dispatched only after that
  call
- `{concurrent: true}`, worker calls `done()` twice — queue halts;
  halt handler receives `DONE_AFTER_DONE`

Environment:

- `{concurrent: true, concurrency: 2, env: {count: 0}}`, two workers
  each await a delay then call `setEnv` with an increment updater —
  the final count is two
- `{concurrent: true}`, worker calls `setEnv` with an updater that
  returns a function — rejected, `INVALID_ENV`, raised into the worker

Halt:

- `{concurrent: true, concurrency: 2}`, worker `"a"` calls `halt(1)`
  while `"b"` is in flight; `"b"` later calls `done()` — the halt
  handler was invoked exactly once, with `1`; nothing further is
  dispatched
- `{concurrent: true, concurrency: 2}`, worker `"a"` halts while `"b"`
  is in flight; `"b"` later calls `send("c", 1)` — the task to `"c"`
  is present in the task list after halt and is not dispatched
- `{concurrent: true, concurrency: 2}`, worker `"a"` halts while `"b"`
  is still running; the queue is restarted — two new tasks are in
  flight immediately (the in-flight count was reset)
- Continuing the previous case, `"b"` later calls `done()` — the new
  run still dispatches at most two tasks at a time (the late
  completion did not drive the count negative)
- `{concurrent: true, concurrency: 2}`, worker `"a"` halts; worker
  `"b"` later calls `halt(2)` — the halt handler is not invoked a
  second time

---

## Implementation Checklist

1. Error class — canonical condition codes and categories,
   per-condition static factories, `Code` map, `is` guard, `log`
   formatter; everything else raises these errors
2. Task structure and the caller sentinel
3. Queue construction: environment validation, concurrency
   validation, config defaults, in-flight and pump-scheduled
   bookkeeping, `init` static factory
4. `worker` — registration with duplicate rejection
5. `send` — sender/receiver validation, FIFO enqueue, pump request
   when concurrency is enabled and the queue is active
6. `onHalt` / `halt` / `defaultHaltingFunction` — halt path
7. `nextTask` — dequeue, worker lookup, in-flight increment, worker
   context construction (`send`, `done`, `halt`, `getEnv`, `setEnv`),
   task lifecycle guards, in-flight decrement on completion, error
   trap converging on halt, continuation scheduling or pump request
8. Pump — request coalescing, deferred dispatch pass bounded by the
   concurrency limit
9. `start` — activate, reset in-flight count, seed initial task,
   await `nextTask` or request a pump

Building in this order means each step depends only on earlier steps.

---

## Appendix: Annotations & Surfaced Questions

This design doc was extracted from the JavaScript reference
implementation (`src/classes/HiveQueue.ts` and its type definitions)
and extended with the concurrency setting. The following judgment
calls were made.

### Annotations carried from v1

1. **Canonical error types.** The reference implementation ships a
   typed error class whose condition names, codes, and categories this
   document adopts verbatim as the cross-language contract, including
   its per-condition factories, `Code` map, `is` guard, and `log`
   formatter. Message strings are treated as non-contractual (except
   that registration/routing messages carry the offending worker ID),
   since exact wording is an ergonomic choice.
2. **Asynchronous dispatch as a semantic requirement.** The reference
   uses a 1ms timer. This document treats "dispatch runs on a fresh
   call stack" as the portable contract (stack safety) and the
   specific scheduling mechanism as an implementation detail.
3. **`start` never means drained.** `await start(...)` means
   processing has started; it does not mean the queue has drained or
   halted. What "started" means differs by setting (see `start`).
4. **Silent starvation** (`done()` on an empty queue leaves the queue
   active and idle, halt handler never called) is documented as
   contractual. `done()` is a worker-level completion signal, not a
   queue-drain signal.
5. **Asymmetric error routing in the worker context** is preserved as
   contract. Task-scoped `send` failures halt the queue directly,
   while `done`/`halt` guard violations raise into the worker first.
6. **Defensive internal checks** in `nextTask` are documented as
   canonical error conditions. A missing task after dequeue is
   `INVALID_TASK`; a missing worker after lookup is `UNKNOWN_RECEIVER`,
   since unvalidated config-seeded tasks can reach that path.
7. **Environment accessors.** Workers access the environment through
   `getEnv`/`setEnv` rather than a direct reference; `setEnv` takes an
   updater function and *replaces* the environment with its return
   value. Both accessors are synchronous, and this is contract because
   worker code can observably rely on the replacement being complete
   on the next statement.
8. **`getEnv` is guarded.** Because `getEnv` returns object and array
   environment values by reference, it is guarded after task completion
   like the mutating task-scoped operations.
9. **Queues are restartable after halt.** `halt` deactivates the queue
   without clearing pending tasks. A later `start` call on the inactive
   queue is supported and resumes processing from the pending task
   list after appending the new caller-sent task.
10. **Environment reference mutation is a known constraint.**
    `getEnv` and the `setEnv` updater receive object and array values
    by reference. Workers should treat those values as read-only, but
    the implementation does not copy, freeze, or proxy them.
11. **Halt-handler failures signal `HALT_HANDLER_FAILED`.** A failing
    halt handler's error is wrapped as `HALT_HANDLER_FAILED` with the
    original chained as its cause and propagates out of `halt` to its
    invoker rather than being routed back to the handler that just
    failed. It is categorized as a configuration error (4001) on the
    reasoning that the handler is configuration-supplied.
12. **`start` and `halt` are active-state guarded.** `start` only runs
    when the queue is inactive; `halt` only runs when the queue is
    active.
13. **Config-seeded tasks are adopted without construction-time
    routing validation.** Task receiver validation happens when tasks
    are sent through `send` or processed through `nextTask`.
14. **Caller-supplied `from` is supported.** External callers may pass
    a registered worker ID as `from` for fixtures, replay, debugging,
    or advanced queue control.
15. **Failed `start` converges on halt.** The initial `send` inside
    `start` routes failures to the halt handler instead of rejecting
    the start operation, leaving the queue inactive and startable
    again.

### Annotations added in v2

16. **Concurrency is enabled by an explicit flag, not implied by the
    limit.** Enabling concurrency changes when the queue dispatches
    (on arrival, not only on `done()`), which is a semantic change
    independent of how many slots exist. A `concurrency` of one with
    the flag on is therefore not the same queue as the default. The
    flag makes that difference visible at the config site, and a
    limit above one without the flag is rejected rather than silently
    enabling the setting.
17. **Dispatch is always deferred.** A synchronous dispatch from
    `send` would run the target worker on the sender's stack, which
    reintroduces stack growth and makes `send` return after arbitrary
    other work has run. Deferring also guarantees that the task list
    and in-flight count only change between synchronous sections,
    which is what makes the halt and restart rules simple to state.
18. **Pump requests coalesce.** Many `send` calls in one synchronous
    section produce one dispatch pass, bounded by the concurrency
    limit, rather than one timer per send.
19. **Worker return does not complete a task in either setting.**
    Implicit completion on return would break the legitimate pattern
    of calling `done()` from a later callback and would fork the
    worker contract on the flag. A worker that never completes is a
    worker defect; the queue does not detect it. Timeouts remain a
    future extension.
20. **No environment coordination beyond atomic `setEnv`.** The
    updater form already provides an atomic read-modify-write.
    Locking would turn the environment into a protocol and would
    interact badly with annotation 19, since a worker holding a lock
    and never completing would block the environment for everyone.
21. **`start` resolves after scheduling when concurrency is enabled.**
    With a pump in the loop, the only thing `start` does is begin.
    Awaiting the first worker would privilege one slot arbitrarily
    once several tasks dispatch at once.
22. **Halt terminates the run; restart resets the in-flight count.**
    Carrying the count across a restart would let an orphaned worker
    that never completes permanently shrink the next run's capacity.
    Resetting means a new run may briefly overlap with orphans from
    the previous one, bounded by the previous limit, and orphan
    completions are clamped so the count stays consistent.
23. **One scheduling mechanism for both settings.** The timer already
    yields to the host between dispatches, which is the property an
    event-loop style queue wants, and sharing it means the ordering
    guarantees hold identically in both settings.
24. **`nextTask` does not enforce the limit.** It is the single-task
    primitive; the pump is the policy. A manual `nextTask` call
    dispatching past the limit is the caller's explicit choice, and
    the dispatched task is counted like any other.

### Surfaced Questions

No unresolved owner questions remain in this document.
