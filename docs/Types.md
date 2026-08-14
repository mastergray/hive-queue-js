# Types

Types and constants that define the worker contract used by `HiveQueue`.
These types describe sender identity, shared environment values, worker
functions, halting functions, and the caller sentinel.

### HIVE_QUEUE_CALLER :: SYMBOL

Unique symbol used as the sender when a task is created directly by the
caller instead of by a registered worker. `send` uses this value by default
when `from` is omitted.

```ts
queue.send({
    to: "print",
    data: "hello"
});
```

### hiveQueueSenderID :: STRING | typeof HIVE_QUEUE_CALLER

Sender identity for a task. A sender may be a registered worker ID string
or the `HIVE_QUEUE_CALLER` sentinel.

```ts
queue.send({
    from: "producer",
    to: "consumer",
    data: 10
});
```

### hiveQueueEnv :: ANY EXCEPT FUNCTION

Shared environment value used by the queue. `HiveQueue` allows any
environment value except a function. TypeScript models this with a
conditional type, and the runtime checks construction and `setEnv()` updates.

```ts
type Env = {
    total: number;
};

const queue = HiveQueue.init<Env>({
    env: {
        total: 10
    }
});
```

### hiveQueueWorkerFunction :: hiveQueueWorkerProps -> PROMISE<VOID>

Asynchronous function bound to a worker ID. A worker receives the current
task, a `send` callback for delegating more work, a `done` callback for
continuing the queue, a `halt` callback for stopping the queue, `getEnv`
for reading shared state, and `setEnv` for replacing shared state.

| Property | Type | Description |
|----------|------|-------------|
| task | [hiveQueueTask](./Interfaces.md#hivequeuetask) | Task being operated on |
| send | STRING, ANY -> PROMISE<VOID> | Enqueues a task for another worker |
| done | VOID -> PROMISE<VOID> | Marks the task complete and schedules queue continuation |
| halt | ANY -> PROMISE<VOID> | Stops the queue with a value or error |
| getEnv | VOID -> [hiveQueueEnv](#hivequeueenv) | Returns the current shared environment |
| setEnv | CALLBACK -> VOID | Replaces the shared environment with the callback result |

```ts
type Env = {
    total: number;
};

queue.worker("add", async ({ task, send, done, getEnv, setEnv }) => {
    setEnv((env: Env) => ({
        ...env,
        total: env.total + task.data
    }));

    const env = getEnv();

    await send("print", env.total);
    await done();
});
```

`getEnv()` and `setEnv()` cannot be used after `done()` or `halt()`.
`setEnv()` also cannot install a function as the next environment.
`getEnv()` and the `setEnv()` updater both receive object and array values
by reference, so direct mutation of an already-received value can bypass the
`setEnv()` guard.

### hiveQueueHaltingFunction :: ANY -> PROMISE<VOID>

Asynchronous function called when the queue halts. It receives either a
normal halt value or an error routed through the queue halt path.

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

### hiveQueueErrorCategory :: STRING

Category assigned to a `HiveQueueError`. Supported categories are
`registration`, `routing`, `lifecycle`, `configuration`, and `internal`.

### hiveQueueErrorCode :: NUMBER

Numeric code assigned to a `HiveQueueError`. Codes are exposed through
`HiveQueueError.Code` for comparisons.

| Code Name | Value | Category |
|-----------|-------|----------|
| WORKER_ALREADY_BOUND | 1000 | registration |
| UNKNOWN_SENDER | 2000 | routing |
| UNKNOWN_RECEIVER | 2001 | routing |
| SEND_AFTER_DONE | 3000 | lifecycle |
| DONE_AFTER_DONE | 3001 | lifecycle |
| HALT_AFTER_DONE | 3002 | lifecycle |
| SET_ENV_AFTER_DONE | 3003 | lifecycle |
| GET_ENV_AFTER_DONE | 3004 | lifecycle |
| INVALID_ENV | 4000 | configuration |
| HALT_HANDLER_FAILED | 4001 | configuration |
| INVALID_TASK | 5000 | internal |

### hiveQueueErrorLogFormatter :: STRING, NUMBER, STRING -> STRING

Formatter callback accepted by `HiveQueueError.log`. It receives the error
message, numeric code, and category, then returns the string written to
`console.error`.

```ts
error.log((message, code, category) => {
    return `[${category}:${code}] ${message}`;
});
```

### HiveQueueError

Error class used for errors created by `HiveQueue` itself. See
[HiveQueueError](./HiveQueueError.md) for the constructor, static
factories, code table, and logging behavior.

```ts
import { HiveQueueError } from "hive-queue";

const error = HiveQueueError.UNKNOWN_RECEIVER("printer");
```
