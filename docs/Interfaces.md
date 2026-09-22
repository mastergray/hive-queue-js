# Interfaces

Interfaces that define the config and task object shapes used by
`HiveQueue`. These interfaces describe data passed into the queue and data
stored in the task list.

### hiveQueueConfig

Configuration object accepted by `HiveQueue` and `HiveQueue.init`.
All fields are optional. Missing fields are replaced by queue defaults.

| Property | Type | Description |
|----------|------|-------------|
| workers | ?MAP<STRING, [hiveQueueWorkerFunction](./Types.md#hivequeueworkerfunction)> | Initial worker registry |
| tasks | ?ARRAY<[hiveQueueTask](#hivequeuetask)> | Initial task list |
| env | ?[hiveQueueEnv](./Types.md#hivequeueenv) | Shared state used by workers |
| isActive | ?BOOL | Whether the queue starts in an active processing state |
| onHalt | ?[hiveQueueHaltingFunction](./Types.md#hivequeuehaltingfunction) | Function called when the queue halts |
| concurrent | ?BOOL | Enables concurrent processing: tasks dispatch on arrival and more than one may be in flight (default `false`) |
| concurrency | ?NUMBER | Maximum tasks in flight at once; a positive integer that may only exceed `1` when `concurrent` is `true` (default `1`) |

```ts
import { HiveQueue } from "hive-queue";

const queue = HiveQueue.init({
    env: {
        total: 10
    },
    isActive: false,
    onHalt: async (value) => {
        console.log(value);
    }
});
```

### hiveQueueTask

Task object stored by the queue and passed to worker functions. `from`
identifies the sender, `to` identifies the target worker, and `data` is the
value being delegated.

| Property | Type | Description |
|----------|------|-------------|
| from | [hiveQueueSenderID](./Types.md#hivequeuesenderid) | Worker ID or caller sentinel that sent the task |
| to | STRING | Worker ID that should process the task |
| data | ANY | Value passed to the worker |

```ts
queue.send({
    to: "print",
    data: "hello"
});
```
