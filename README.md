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
* **Shared environment**: Pass mutable state through `env` for worker coordination
* **Task lifecycle guards**: Prevent `send`, `done`, and `halt` misuse after completion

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

Use `env` to share mutable state between workers:

```ts
import { HiveQueue } from "hive-queue";

await HiveQueue.init({
    env: {
        total: 3,
        count: 0
    }
})
    .worker("increment", async ({ task, send, done, halt, env }) => {
        env.count += task.data;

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

### Error Handling

Thrown worker errors halt the queue and are passed to `onHalt`:

```ts
import { HiveQueue } from "hive-queue";

await HiveQueue.init()
    .worker("fail", async () => {
        throw new Error("worker failed");
    })
    .onHalt(async (value) => {
        if (value instanceof Error) {
            console.error(value.message);
            return;
        }

        console.log(value);
    })
    .start({
        to: "fail",
        data: null
    });
```

## Notice

`hive-queue` is under active development. The core worker and queue API is
small, but naming, packaging, and runtime guard behavior may change.
