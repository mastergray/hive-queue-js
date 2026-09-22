# HiveQueueError

Error class used for errors created by `HiveQueue` itself. Worker-thrown
errors can still be any value. `HiveQueueError` adds a numeric code and
category to the normal JavaScript `Error` message.

Related references: [HiveQueue](./HiveQueue.md), [Types](./Types.md).

### Properties

| Property | Type | Description |
|----------|------|-------------|
| name | STRING | Always `HiveQueueError` |
| message | STRING | Human-readable error message |
| code | [hiveQueueErrorCode](./Types.md#hivequeueerrorcode) | Stable numeric error code |
| category | [hiveQueueErrorCategory](./Types.md#hivequeueerrorcategory) | Error category name |

### CONSTRUCTOR :: hiveQueueErrorCode, hiveQueueErrorCategory, STRING, ?OBJECT -> hiveQueueError

Creates a `HiveQueueError` from a code, category, and message. An optional
error-options object (e.g., `{ cause }`) is forwarded to the base `Error`,
which is how `HALT_HANDLER_FAILED` chains the original failure. Most callers
should use the static factory methods instead because they bind the correct
code and category for each canonical condition.

```ts
import { HiveQueueError } from "hive-queue";

const error = new HiveQueueError(
    HiveQueueError.Code.UNKNOWN_RECEIVER,
    "routing",
    "No worker ID \"printer\" To Send To!"
);
```

### hiveQueueError.log :: ?hiveQueueErrorLogFormatter -> VOID

Writes the error to `console.error`. Without a formatter, the output
includes category, code, and message.

```ts
const error = HiveQueueError.UNKNOWN_RECEIVER("printer");

error.log();
```

Use a formatter to customize the emitted string. The formatter receives
the message, code, and category.

```ts
error.log((message, code, category) => {
    return `[${new Date().toISOString()}] [${category}:${code}] ${message}`;
});
```

### HiveQueueError.is :: UNKNOWN -> BOOL

Type guard that checks whether a value is a `HiveQueueError`.

```ts
queue.onHalt(async (value) => {
    if (HiveQueueError.is(value)) {
        value.log();
        return;
    }

    console.log(value);
});
```

### HiveQueueError.Code :: OBJECT

Static code table used for stable comparisons.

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
| INVALID_CONCURRENCY | 4002 | configuration |
| INVALID_TASK | 5000 | internal |

```ts
if (error.code === HiveQueueError.Code.UNKNOWN_RECEIVER) {
    error.log();
}
```

### HiveQueueError.WORKER_ALREADY_BOUND :: STRING -> hiveQueueError

Creates a registration error for an already-bound worker ID.

```ts
throw HiveQueueError.WORKER_ALREADY_BOUND("print");
```

### HiveQueueError.UNKNOWN_SENDER :: STRING -> hiveQueueError

Creates a routing error for an unregistered sender worker ID.

```ts
throw HiveQueueError.UNKNOWN_SENDER("producer");
```

### HiveQueueError.UNKNOWN_RECEIVER :: STRING -> hiveQueueError

Creates a routing error for an unregistered receiver worker ID.

```ts
throw HiveQueueError.UNKNOWN_RECEIVER("consumer");
```

### HiveQueueError.SEND_AFTER_DONE :: VOID -> hiveQueueError

Creates a lifecycle error for calling `send()` after task completion.

```ts
throw HiveQueueError.SEND_AFTER_DONE();
```

### HiveQueueError.DONE_AFTER_DONE :: VOID -> hiveQueueError

Creates a lifecycle error for calling `done()` after task completion.

```ts
throw HiveQueueError.DONE_AFTER_DONE();
```

### HiveQueueError.HALT_AFTER_DONE :: VOID -> hiveQueueError

Creates a lifecycle error for calling `halt()` after task completion.

```ts
throw HiveQueueError.HALT_AFTER_DONE();
```

### HiveQueueError.SET_ENV_AFTER_DONE :: VOID -> hiveQueueError

Creates a lifecycle error for calling `setEnv()` after task completion.

```ts
throw HiveQueueError.SET_ENV_AFTER_DONE();
```

### HiveQueueError.GET_ENV_AFTER_DONE :: VOID -> hiveQueueError

Creates a lifecycle error for calling `getEnv()` after task completion.

```ts
throw HiveQueueError.GET_ENV_AFTER_DONE();
```

### HiveQueueError.INVALID_ENV :: VOID -> hiveQueueError

Creates a configuration error for using a function as the queue
environment.

```ts
throw HiveQueueError.INVALID_ENV();
```

### HiveQueueError.HALT_HANDLER_FAILED :: UNKNOWN -> hiveQueueError

Creates a configuration error for a failing halt handler. The original halt
handler error is attached as the cause.

```ts
try {
    await queue.halt(true);
} catch (err) {
    throw HiveQueueError.HALT_HANDLER_FAILED(err);
}
```

### HiveQueueError.INVALID_CONCURRENCY :: VOID -> hiveQueueError

Creates a configuration error for an invalid `concurrency` value. The value
must be a positive integer, and may only exceed `1` when `concurrent` is
`true`.

```ts
throw HiveQueueError.INVALID_CONCURRENCY();
```

### HiveQueueError.INVALID_TASK :: VOID -> hiveQueueError

Creates an internal error for an impossible or invalid task state during
queue processing.

```ts
throw HiveQueueError.INVALID_TASK();
```

## References

* [HiveQueue](./HiveQueue.md)
* [Interfaces](./Interfaces.md)
* [Types](./Types.md)
