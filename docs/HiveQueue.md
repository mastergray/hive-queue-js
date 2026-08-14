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

### CONSTRUCTOR :: ?hiveQueueConfig -> hiveQueue

Creates a queue instance. The config object may provide an initial worker
map, task list, shared environment, active state, and halting function.
Missing fields default to an empty worker map, empty task list, empty
environment, inactive state, and the default halting function. The initial
environment cannot be a function.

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

Activates the queue, sends the initial task, and processes the next pending
task if the queue is inactive. If the queue is already active, `start` does
nothing and no new caller task is enqueued. If `to` does not reference a
registered worker ID, the queue halts and the halting function receives the
`UNKNOWN_RECEIVER` error — `start` itself resolves, and the queue is left
inactive so it can be started again. Errors during worker processing halt
the queue the same way.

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

```ts
await queue
    .onHalt(async (value) => {
        console.log(value);
    })
    .halt("stopped");
```

### hiveQueue.nextTask :: VOID -> PROMISE<VOID>

Processes one pending task if the queue is active. The method removes the
next task, finds its worker, and invokes that worker with task-scoped
callbacks. A worker must call either `done()` to schedule the next task or
`halt(value)` to stop the queue. `send`, `done`, `halt`, `getEnv`, and
`setEnv` are guarded after task completion.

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
