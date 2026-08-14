# Hive Queue — Language-Agnostic Design Document

## Purpose

This document describes the design of a minimal asynchronous task queue
for delegating work to named worker functions. Tasks are routed to
workers by string ID, workers may enqueue new tasks for other workers,
and each worker explicitly continues or halts processing through a
continuation-passing contract. It captures the behavior, contracts, and
error semantics without reference to any specific language runtime.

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
| `done` | Task-scoped continuation: mark this task complete and schedule the next |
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

A queue instance owns exactly five pieces of state:

- **Worker registry** — a map from worker ID (string) to worker function
- **Task list** — an ordered FIFO list of pending tasks
- **Environment** — a shared value readable and replaceable by every worker
- **Active flag** — whether the queue is currently processing tasks
- **Halt handler** — the function invoked when the queue stops

There is no global state. Two queue instances are fully independent.

### 2. Workers Control Continuation (CPS Contract)

The queue never advances on its own. After a worker is invoked with a
task, processing continues only if that worker calls `done()`, and
stops only if that worker (or an error) triggers `halt`. `done()` means
the worker is finished with its current task; it is the continuation
mechanism that schedules the next task, not a promise that the whole
queue has drained. A worker that returns without calling either leaves
the queue idle — active, but not processing. This means:

- Exactly one of `done()` or `halt(value)` should end each task
- A completion guard enforces at-most-once completion per task
  (see Task Lifecycle Guards)
- The queue is cooperative: a worker that never completes stalls it

### 3. Continuation Runs on a Fresh Call Stack

`done()` marks the task complete immediately but schedules the next
task asynchronously, on a new call stack, via the host's deferred
scheduling mechanism (e.g., a zero/minimal-delay timer). This means:

- Arbitrarily long task chains cannot overflow the call stack
- The operation that started processing resolves after the *first*
  task completes, not when the queue drains (see `start`)

### 4. All Failures Converge on Halt

Any error raised during task processing — a worker throwing, a
delegation to an unknown worker, a lifecycle guard violation — routes
to `halt(error)`. The halt handler is the single exit point for both
normal results and errors, and it must distinguish them (e.g., by
checking whether the received value is an error).

### 5. Coordination Through a Shared Environment

Workers do not return values to each other. They coordinate by passing
`data` on tasks and through the queue's shared environment, accessed
via two task-scoped accessors: `getEnv()` reads the current
environment, and `setEnv(updater)` replaces it with the result of
applying an updater function to the current value. A replacement made
by one worker is visible to every worker invoked afterward. The
environment may be any value except a function (see Validation Rules).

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

**Config**: `{ workers?: map, tasks?: list, env?: any, isActive?: bool, onHalt?: function }`

All fields optional. Defaults: empty worker map, empty task list, an
empty structure as the environment, inactive, default halt handler.
The environment may be any value except a function.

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
2. Each missing config field takes its default (see Data Structures)

Provided `workers`, `tasks`, and `env` are adopted by reference, not
copied.

Edge cases:

- Initial `tasks` supplied via config are **not** validated against the
  worker registry at construction time. Validation happens only in
  `send`. A pre-seeded task addressed to an unregistered worker
  surfaces as an error at processing time (see `nextTask`).
- `isActive: true` in config allows driving the queue manually with
  `nextTask` without calling `start`.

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

Errors raised by a direct `send` call (from the queue's caller)
propagate to that caller; they do not halt the queue.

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
the queue is inactive. A `HALT_HANDLER_FAILED` error is never routed
back to the halt handler (that handler already failed); it propagates
out of `halt` to whoever invoked it (see Error Routing).

### `start({to, data}) -> void` (asynchronous)

Activates the queue and begins processing:

1. If the queue is already active, do nothing and return
2. Set the active flag to true
3. Enqueue `{from: caller sentinel, to, data}` via `send`; if this
   raises (e.g., `UNKNOWN_RECEIVER`), route the error to `halt` and
   return — the queue deactivates, the halt handler receives the
   error, and the start operation completes without rejecting
4. Process the next task via `nextTask` and wait for it

Edge cases:

- Because a failed initial `send` is routed to `halt` (step 3), the
  queue is inactive again afterward and may be started again with a
  corrected task.
- The operation returned by `start` represents starting task
  processing. It completes when the first processed task's worker
  finishes — not when the queue drains. Continuation scheduled by
  `done()` happens on a fresh call stack after `start` has already
  resolved (see Core Concept 3).
- A halted queue may be started again. Pending tasks are preserved
  across halt and restart.

### `nextTask() -> void` (asynchronous)

Processes at most one pending task:

1. If the queue is inactive, do nothing and return
2. If the task list is empty, do nothing and return
3. Remove the first task from the list (FIFO)
4. Look up the task's `to` worker in the registry
5. Create a fresh completion guard for this task (see Task Lifecycle
   Guards)
6. Invoke the worker with the worker context and wait for it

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
continuation.

Steps 3–4 include defensive checks. A removed task that is unexpectedly
missing raises `INVALID_TASK` into the same `halt(error)` path. A
pre-seeded task addressed to an unregistered worker (see Constructor)
halts the queue through this path as `UNKNOWN_RECEIVER`.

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
the failure is discarded.

**`done()`** — completes the task and continues the queue:

1. If the task is already complete, raise `DONE_AFTER_DONE` **into the
   worker** (this error is not trapped by `done` itself; if the worker
   doesn't catch it, it propagates out of the worker and halts the
   queue with the error)
2. Mark the task complete
3. Schedule `nextTask` asynchronously on a fresh call stack

**`halt(value)`** — completes the task and stops the queue:

1. If the task is already complete, raise `HALT_AFTER_DONE` into the
   worker (same propagation as `DONE_AFTER_DONE`)
2. Mark the task complete
3. Invoke the queue's `halt(value)` and wait for it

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
before the next statement in the worker runs. Object and array environment
values are passed by reference to both `getEnv` and the `setEnv` updater;
workers should treat received environment values as read-only and replace
state through `setEnv`.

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
WORKER_ALREADY_BOUND(id) -> error
UNKNOWN_SENDER(id)       -> error
UNKNOWN_RECEIVER(id)     -> error
SEND_AFTER_DONE()        -> error
DONE_AFTER_DONE()        -> error
HALT_AFTER_DONE()        -> error
SET_ENV_AFTER_DONE()     -> error
GET_ENV_AFTER_DONE()     -> error
INVALID_ENV()            -> error
HALT_HANDLER_FAILED(cause) -> error
INVALID_TASK()           -> error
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
subsequent guarded task-scoped call is rejected.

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
| `INVALID_TASK` | 5000 | Internal (5xxx) |

Each condition also carries a lowercase category identifier —
`registration`, `routing`, `lifecycle`, `configuration`, `internal` —
matching its code block above. The identifier is what appears in the
error's `category` field and in `log` output.

### Error Routing

Errors travel one of two paths, and which path applies is part of the
contract:

1. **To the caller** — errors raised by direct calls on the queue
   (the constructor's environment validation, `worker`, `send`)
   propagate to whoever made the call. The queue is not halted.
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
- CPS-style worker continuation (`done`) and termination (`halt`)
- Per-task at-most-once completion guards
- Shared mutable environment across workers
- Error convergence on the halt handler
- Stack-safe continuation via asynchronous scheduling
- Restarting a halted queue

### Out of Scope

- **Concurrency / parallel task processing** — exactly one task is
  processed at a time; workers run sequentially
- **Task priorities or reordering** — the queue is strictly FIFO
- **Worker unbinding or rebinding** — the registry is append-only
- **Task cancellation or timeouts** — a stalled worker stalls the queue
  (can be added as a future extension)
- **Persistence or distribution** — the queue is in-memory and
  in-process only
- **Return values from workers** — coordination happens through the
  shared environment and task `data`, never through worker return
  values

---

## Conformance Test Cases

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

### Idle and Starvation Behavior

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

---

## Implementation Checklist

1. Error class — canonical condition codes and categories,
   per-condition static factories, `Code` map, `is` guard, `log`
   formatter; everything else raises these errors
2. Task structure and the caller sentinel
3. Queue construction: environment validation, config defaults,
   `init` static factory
4. `worker` — registration with duplicate rejection
5. `send` — sender/receiver validation, FIFO enqueue
6. `onHalt` / `halt` / `defaultHaltingFunction` — halt path
7. `nextTask` — dequeue, worker lookup, worker context construction
   (`send`, `done`, `halt`, `getEnv`, `setEnv`), task lifecycle
   guards, error trap converging on halt, asynchronous continuation
   scheduling
8. `start` — activate, seed initial task, begin processing

Building in this order means each step depends only on earlier steps.

---

## Appendix: Annotations & Surfaced Questions

This design doc was extracted from the JavaScript reference
implementation (`src/classes/HiveQueue.ts` and its type definitions).
The following judgment calls and open questions were made or found
during extraction.

### Annotations (judgment calls made)

1. **Canonical error types.** The reference implementation ships a
   typed error class whose condition names, codes, and categories this
   document adopts verbatim as the cross-language contract, including
   its per-condition factories, `Code` map, `is` guard, and `log`
   formatter. Message strings are treated as non-contractual (except
   that registration/routing messages carry the offending worker ID),
   since exact wording is an ergonomic choice.
2. **Asynchronous continuation as a semantic requirement.** The
   reference uses a 1ms timer inside `done()`. This document treats
   "continuation runs on a fresh call stack" as the portable contract
   (stack safety) and the specific scheduling mechanism as an
   implementation detail.
3. **`start` resolves after the first task** as intended contract.
   `await start(...)` means processing has started and the first task
   has been invoked; it does not mean the queue has drained or halted.
4. **Silent starvation** (`done()` on an empty queue leaves the queue
   active and idle, halt handler never called) is documented as
   contractual. `done()` is a worker-level continuation signal, not a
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
   value. This document treats replacement-via-updater as the
   coordination contract. Both accessors are synchronous in the
   reference; this is documented as contract because worker code can
   observably rely on the replacement being complete on the next
   statement.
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
    failed. By the time the wrap is raised the queue has already
    stopped, so the stopping contract is unaffected; on the
    worker-invoked path the wrap surfaces to the worker rather than
    the external caller (see Error Routing). It is categorized as a
    configuration error (4001) on the reasoning that the handler is
    configuration-supplied; a dedicated category is a defensible
    alternative.
12. **`start` and `halt` are active-state guarded.** `start` only runs
    when the queue is inactive; calling it while active does nothing.
    `halt` only runs when the queue is active; calling it while
    inactive does nothing.
13. **Config-seeded tasks are adopted without construction-time
    routing validation.** A queue may be constructed with tasks before
    all workers are registered. Task receiver validation happens when
    tasks are sent through `send` or processed through `nextTask`, not
    when config is adopted.
14. **Caller-supplied `from` is supported.** External callers may pass
    a registered worker ID as `from` for fixtures, replay, debugging,
    or advanced queue control. The worker-context `send` still stamps
    `from` automatically with the current worker ID.
15. **Failed `start` converges on halt.** The initial `send` inside
    `start` routes failures to the halt handler instead of rejecting
    the start operation, keeping Core Concept 4 uniform and leaving
    the queue inactive and startable again. This supersedes an
    earlier draft in which the error propagated to the caller and
    left the active flag set — which, combined with `start`'s
    active-state guard, made a corrected retry a silent no-op.

### Surfaced Questions

No unresolved owner questions remain in this document.
