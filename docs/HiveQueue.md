# HiveQueue

Class that implements an asynchronous task queue for delegating task data
to named worker functions. A `HiveQueue` instance owns the worker registry,
task queue, shared environment, active state, and halting behavior.

Related references: [HiveQueueError](./HiveQueueError.md), [Interfaces](./Interfaces.md), [Types](./Types.md).

### Properties

| Property | Type | Description |
|----------|------|-------------|
| workers | MAP<STRING, [hiveQueueWorkerFunction](./Types.md#hivequeueworkerfunction)> | Worker functions keyed by worker ID |
| tasks | ARRAY<[hiveQueueTask](./Interfaces.md#hivequeuetask)> | Pending tasks to process |
| env | [hiveQueueEnv](./Types.md#hivequeueenv) | Shared state used by workers |
| isActive | BOOL | Whether the queue is currently processing tasks |
| haltFn | [hiveQueueHaltingFunction](./Types.md#hivequeuehaltingfunction) | Function called when the queue halts |
| concurrent | BOOL | Whether concurrent processing is enabled |
| concurrency | NUMBER | Maximum number of tasks in flight at once |
| inFlight | NUMBER | Number of dispatched tasks that have not yet completed |
| pumpScheduled | BOOL | Whether a concurrent dispatch pass is already pending |

### CONSTRUCTOR :: ?hiveQueueConfig -> hiveQueue

Creates a queue instance. The config object may provide an initial worker
map, task list, shared environment, active state, halting function, and
concurrency settings. Missing fields default to an empty worker map, empty
task list, empty environment, inactive state, the default halting function,
concurrency disabled, and a concurrency limit of `1`. The initial
environment cannot be a function. `concurrency` must be a positive integer
and may only exceed `1` when `concurrent` is `true`; otherwise the
constructor throws
[INVALID_CONCURRENCY](./HiveQueueError.md#hivequeueerrorinvalid_concurrency--void---hivequeueerror).

```ts
import { HiveQueue } from "hive-queue";

const queue = new HiveQueue({
    env: {
        total: 10
    }
});
```

### HiveQueue.init :: ?hiveQueueConfig -> hiveQueue

Creates a queue instance through the static factory method. This is the
chainable entry point used by the examples and returns a new `HiveQueue`
with the same defaults as the constructor.

```ts
import { HiveQueue } from "hive-queue";

const queue = HiveQueue.init({
    env: {
        total: 10
    }
});
```

### hiveQueue.worker :: STRING, hiveQueueWorkerFunction -> SELF

Binds a worker ID to an asynchronous worker function. The ID must not
already be registered. The worker receives the task, `send`, `done`,
`halt`, `getEnv`, and `setEnv` values when a matching task is processed.
Chainable.

```ts
queue.worker("print", async ({ task, halt }) => {
    console.log(task.data);
    await halt(true);
});
```

### hiveQueue.send :: { ?from: hiveQueueSenderID, to: STRING, data: ANY } -> SELF

Adds a task to the queue. `to` must reference a registered worker ID. If
`from` is a string, it must also reference a registered worker ID. If
`from` is omitted, the task is treated as sent by the caller. Chainable.

When `concurrent` is `true` and the queue is active, `send` also requests a
deferred dispatch pass, so a task sent to an idle queue is picked up without
any further call. When `concurrent` is `false`, `send` only enqueues.

```ts
queue
    .worker("print", async ({ task, halt }) => {
        console.log(task.data);
        await halt(true);
    })
    .send({
        to: "print",
        data: "hello"
    });
```

### hiveQueue.onHalt :: hiveQueueHaltingFunction -> SELF

Sets the function called when the queue halts. The halting function receives
the value passed to `halt`, including errors routed through the queue halt
path. Chainable.

```ts
import { HiveQueueError } from "hive-queue";

queue.onHalt(async (value) => {
    if (HiveQueueError.is(value)) {
        value.log();
        return;
    }

    console.log(value);
});
```

### hiveQueue.start :: { to: STRING, data: ANY } -> PROMISE<VOID>

Activates the queue, resets the in-flight count, sends the initial task,
and begins processing if the queue is inactive. If the queue is already
active, `start` does nothing and no new caller task is enqueued. If `to`
does not reference a registered worker ID, the queue halts and the halting
function receives the `UNKNOWN_RECEIVER` error — `start` itself resolves,
and the queue is left inactive so it can be started again. Errors during
worker processing halt the queue the same way.

The returned promise never means the queue has drained. When `concurrent` is
`false`, it resolves when the first worker function returns. When
`concurrent` is `true`, it resolves as soon as the first dispatch pass is
scheduled, before any worker runs. Use `onHalt` to learn when work finished.

```ts
await queue
    .worker("print", async ({ task, halt }) => {
        console.log(task.data);
        await halt(true);
    })
    .start({
        to: "print",
        data: "hello"
    });
```

### hiveQueue.halt :: ANY -> PROMISE<VOID>

Stops an active queue by setting `isActive` to `false`, then calls the
configured halting function with the provided value. If the queue is already
inactive, `halt` does nothing. Workers call the `halt` callback when
processing should stop instead of continue. If the halting function itself
throws, `halt` rejects with a
[HALT_HANDLER_FAILED](./HiveQueueError.md#hivequeueerrorhalt_handler_failed--unknown---hivequeueerror)
error carrying the original failure as its cause.

Halt ends the run. Workers still executing when the queue halts are not
stopped, but their further effect on the queue is void: a later `done()` or
`halt()` from them is a no-op, and a later `send()` only enqueues a task for
the next run. A subsequent `start` begins with a fresh in-flight count.

```ts
await queue
    .onHalt(async (value) => {
        console.log(value);
    })
    .halt("stopped");
```

### hiveQueue.nextTask :: VOID -> PROMISE<VOID>

Processes one pending task if the queue is active. The method removes the
next task, finds its worker, counts the task as in flight, and invokes that
worker with task-scoped callbacks. A worker must call either `done()` to
complete the task or `halt(value)` to stop the queue. `send`, `done`,
`halt`, `getEnv`, and `setEnv` are guarded after task completion.

`nextTask` does not consult the concurrency limit. It always dispatches one
task; the limit is enforced by the dispatch pass that concurrent processing
runs on. A manual call with `concurrent` enabled dispatches regardless of how
many tasks are already in flight.

```ts
const queue = HiveQueue.init({ isActive: true })
    .worker("print", async ({ task, halt }) => {
        console.log(task.data);
        await halt(true);
    })
    .send({
        to: "print",
        data: "hello"
    });

await queue.nextTask();
```

### Concurrent Processing

By default a queue processes one task at a time and advances only when the
current worker calls `done()`. A worker that calls `done()` with nothing
pending leaves the queue idle, and a later `send()` only enqueues.

Setting `concurrent: true` changes when the queue dispatches. Tasks are
dispatched on arrival, up to `concurrency` at once, and a queue that has
gone idle wakes on the next `send()`. The worker contract is unchanged: a
task completes only when its worker calls `done()` or `halt()`, and the
lifecycle guards behave identically. Dispatch order stays FIFO; completion
order is unspecified.

```ts
const queue = HiveQueue.init({ concurrent: true, concurrency: 4 })
    .worker("fetch", async ({ task, send, done }) => {
        const body = await fetch(task.data).then((res) => res.text());
        await send("store", body);
        await done();
    })
    .worker("store", async ({ task, setEnv, done }) => {
        setEnv((env) => ({ ...env, pages: [...env.pages, task.data] }));
        await done();
    });

await queue.start({ to: "fetch", data: "https://example.com/1" });
queue.send({ to: "fetch", data: "https://example.com/2" });
queue.send({ to: "fetch", data: "https://example.com/3" });
```

A worker that returns without calling `done()` or `halt()` holds its slot
until it does. With `concurrency: 1` this stalls the queue; with a higher
limit it permanently occupies one slot. The queue does not detect this.

### Shared Environment Behavior

Workers read shared state with `getEnv()` and replace shared state with
`setEnv(callback)`. The callback receives the current environment and must
return the next environment value.

```ts
type Env = {
    count: number;
};

const queue = HiveQueue.init<Env>({
    env: {
        count: 0
    }
});

queue.worker("increment", async ({ task, halt, getEnv, setEnv }) => {
    setEnv((env) => ({
        ...env,
        count: env.count + task.data
    }));

    await halt(getEnv().count);
});
```

`setEnv()` is atomic per call: the read, the updater, and the write happen
synchronously with no interleaving. With `concurrent: true`, a worker that
calls `getEnv()`, awaits, and then calls `setEnv()` with a value derived from
that earlier read is racing with other in-flight workers. Perform
read-modify-write entirely inside the updater instead. Because `setEnv()`
replaces the whole environment, concurrent workers that return a fresh
object must carry forward the fields they do not own.

`HiveQueue` rejects function values for `env` during construction and when
`setEnv()` returns a new environment. `getEnv()` returns the current
environment value, and the `setEnv()` updater receives the current
environment value. Object and array values are passed by reference, so
workers should treat those values as read-only and replace shared state
through `setEnv()`. `getEnv()` and `setEnv()` cannot be used after `done()`
or `halt()`, but already-returned object references can still be mutated
directly.

### HiveQueue.defaultHaltingFunction :: ANY -> PROMISE<VOID>

Default halting function used when no `onHalt` callback is configured. It
logs the received value with `console.log`.

```ts
await HiveQueue.defaultHaltingFunction("stopped");
```

## References

* [Interfaces](./Interfaces.md)
* [Types](./Types.md)
* [HiveQueueError](./HiveQueueError.md)
