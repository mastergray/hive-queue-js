# hive-queue

`hive-queue` is a minimalist asynchronous task queue for delegating work to
named worker functions. Tasks are sent to worker IDs, workers can enqueue
new tasks for other workers, and `done()` continues processing when the
current worker has finished. The queue uses a CPS-style worker contract so
each worker controls when task processing continues or halts.

**Key Features:**

* **Worker registry**: Bind string IDs to asynchronous worker functions
* **Queued task routing**: Send task data from one worker to another by ID
* **CPS continuation**: Workers call `done()` when the current task is complete
* **Halting hook**: Stop the queue and handle final values or errors with `onHalt`
* **Shared environment**: Coordinate workers with `getEnv()` and `setEnv()`
* **Task lifecycle guards**: Prevent `send`, `done`, `halt`, `getEnv`, and `setEnv` misuse after completion
* **Optional concurrency**: Enable dispatch on arrival with a configurable number of tasks in flight

## Install

Install from GitHub:

```sh
npm install mastergray/hive-queue-js
```

## Examples

### Basic Queue

Define a worker and start the queue with an initial task:

```ts
import { HiveQueue } from "hive-queue";

await HiveQueue.init()
    .worker("log", async ({ task, halt }) => {
        console.log(task.data);
        await halt(true);
    })
    .onHalt(async (value) => {
        console.log(value);
    })
    .start({
        to: "log",
        data: "hello"
    });
```

### Worker Delegation

Send work from one worker to another, then call `done()` to continue:

```ts
import { HiveQueue } from "hive-queue";

await HiveQueue.init()
    .worker("double", async ({ task, send, done }) => {
        await send("print", task.data * 2);
        await done();
    })
    .worker("print", async ({ task, halt }) => {
        console.log(task.data);
        await halt(task.data);
    })
    .onHalt(async (value) => {
        console.log("finished", value);
    })
    .start({
        to: "double",
        data: 21
    });
```

### Shared Environment

Use `env` to initialize shared state, `getEnv()` to read it, and `setEnv()`
to replace it:

```ts
import { HiveQueue } from "hive-queue";

type Env = {
    total: number;
    count: number;
};

await HiveQueue.init<Env>({
    env: {
        total: 3,
        count: 0
    }
})
    .worker("increment", async ({ task, send, done, halt, getEnv, setEnv }) => {
        setEnv((env) => ({
            ...env,
            count: env.count + task.data
        }));

        const env = getEnv();

        if (env.count < env.total) {
            await send("increment", 1);
            await done();
            return;
        }

        await halt(env.count);
    })
    .onHalt(async (value) => {
        console.log("count", value);
    })
    .start({
        to: "increment",
        data: 1
    });
```

### Concurrent Processing

By default the queue processes one task at a time and only advances when
the current worker calls `done()`. Set `concurrent: true` to dispatch tasks
as they arrive, with up to `concurrency` in flight at once. Workers are
written the same way in both settings; only the scheduling changes.

```ts
import { HiveQueue } from "hive-queue";

const queue = HiveQueue.init({ concurrent: true, concurrency: 3 })
    .worker("work", async ({ task, done }) => {
        await new Promise((resolve) => setTimeout(resolve, task.data));
        console.log("finished", task.data);
        await done();
    });

await queue.start({ to: "work", data: 300 });
queue.send({ to: "work", data: 100 });
queue.send({ to: "work", data: 200 });
// finished 100, finished 200, finished 300
```

A concurrent queue that runs out of tasks stays active and wakes on the
next `send()`. `concurrency` must be a positive integer and may only exceed
`1` when `concurrent` is `true`.

### Shared Environment Constraints

`HiveQueue` does not allow `env` to be a function. This is checked when the
queue is created and when `setEnv()` replaces the current environment.

`getEnv()` returns the current environment value, and the `setEnv()` updater
receives the current environment value. If that value is an object or array,
it is passed by reference. Workers should treat environment values received
from `getEnv()` or `setEnv()` as read-only and replace shared state by
returning a new value from `setEnv()`. `HiveQueue` guards `getEnv()` and
`setEnv()` after `done()` or `halt()`, but it does not prevent direct
mutation of object references that were already handed to a worker.

### Error Handling

Thrown worker errors halt the queue and are passed to `onHalt`. Errors
created by `HiveQueue` itself are `HiveQueueError` instances with a
category and numeric code:

```ts
import { HiveQueue, HiveQueueError } from "hive-queue";

await HiveQueue.init()
    .worker("fail", async () => {
        throw new Error("worker failed");
    })
    .onHalt(async (value) => {
        if (HiveQueueError.is(value)) {
            value.log((message, code, category) => {
                return `[${category}:${code}] ${message}`;
            });
            return;
        }

        console.log(value);
    })
    .start({
        to: "fail",
        data: null
    });
```

`HiveQueueError.Code` exposes stable numeric codes for comparisons. A
failing halt handler is wrapped as `HALT_HANDLER_FAILED` with the original
failure attached as the cause. Internal queue invariants use the `internal`
category, including `INVALID_TASK`.

Reference docs:

* [HiveQueue](./docs/HiveQueue.md)
* [HiveQueueError](./docs/HiveQueueError.md)
* [Interfaces](./docs/Interfaces.md)
* [Types](./docs/Types.md)

## Development

Run the TypeScript check, build, and conformance suite:

```sh
npm run check
npm run build
npm test
```

The conformance suite is implemented with `ctg-js-test` and follows the
behavioral sections in [the design document](./docs/hive-queue-design-doc.v2.md).
It covers registration, direct send validation, startup behavior,
delegation, environment access, error convergence, lifecycle guards,
restart behavior, idle/starvation behavior, stack-safe continuation, and
concurrent processing.

`INVALID_TASK` is documented as a defensive internal error for impossible
task-list state. It is not expected through normal public API use, so the
suite verifies the error type and related reachable processing behavior
without forcing that impossible state.
