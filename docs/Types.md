# Types

Types and constants that define the worker contract used by `HiveQueue`.
These types describe sender identity, worker functions, halting functions,
and the caller sentinel.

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

### hiveQueueWorkerFunction :: hiveQueueWorkerProps -> PROMISE<VOID>

Asynchronous function bound to a worker ID. A worker receives the current
task, a `send` callback for delegating more work, a `done` callback for
continuing the queue, a `halt` callback for stopping the queue, and shared
mutable `env` state.

| Property | Type | Description |
|----------|------|-------------|
| task | [hiveQueueTask](./Interfaces.md#hivequeuetask) | Task being operated on |
| send | STRING, ANY -> PROMISE<VOID> | Enqueues a task for another worker |
| done | VOID -> PROMISE<VOID> | Marks the task complete and schedules queue continuation |
| halt | ANY -> PROMISE<VOID> | Stops the queue with a value or error |
| env | ANY | Mutable state shared between workers |

```ts
queue.worker("add", async ({ task, send, done, env }) => {
    env.total += task.data;
    await send("print", env.total);
    await done();
});
```

### hiveQueueHaltingFunction :: ANY -> PROMISE<VOID>

Asynchronous function called when the queue halts. It receives either a
normal halt value or an error routed through the queue halt path.

```ts
queue.onHalt(async (value) => {
    if (value instanceof Error) {
        console.error(value.message);
        return;
    }

    console.log(value);
});
```
