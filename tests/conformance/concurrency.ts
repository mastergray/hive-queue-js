import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";
import { isHiveQueueError, throwsHiveQueueError, wait } from "./helpers.ts";

const LARGE_CHAIN_TOTAL = 10000;

// Manual gate a worker can await until the test releases it:
const gate = () => {
    let release!: () => void;
    const opened = new Promise<void>((resolve) => {
        release = resolve;
    });
    return { opened, release };
};

export default CTGTest.init("concurrency")

    /* Configuration */

    .assert("default config disables concurrency with limit of one", () => {
        const queue = HiveQueue.init();
        return !queue.concurrent && queue.concurrency === 1;
    }, CTGTestPredicates.isTrue())
    .assert("enabling concurrency defaults limit to one", () => {
        const queue = HiveQueue.init({ concurrent: true });
        return queue.concurrent && queue.concurrency === 1;
    }, CTGTestPredicates.isTrue())
    .assert("limit of one is accepted without enabling concurrency", () => {
        const queue = HiveQueue.init({ concurrency: 1 });
        return !queue.concurrent && queue.concurrency === 1;
    }, CTGTestPredicates.isTrue())
    .assert("limit above one without enabling concurrency is rejected", () => {
        return throwsHiveQueueError(() => HiveQueue.init({ concurrency: 2 }), HiveQueueError.Code.INVALID_CONCURRENCY);
    }, CTGTestPredicates.isTrue())
    .assert("non positive integer limits are rejected", () => {
        const invalid: unknown[] = [0, -1, 1.5, Number.NaN, "2"];
        return invalid.every((concurrency) => throwsHiveQueueError(
            () => HiveQueue.init({ concurrent: true, concurrency: concurrency as number }),
            HiveQueueError.Code.INVALID_CONCURRENCY
        ));
    }, CTGTestPredicates.isTrue())

    /* Dispatch */

    .assert("concurrent queue wakes on send after going idle", async () => {
        let invoked = 0;
        const queue = HiveQueue.init({ concurrent: true })
            .worker("a", async ({ done }) => {
                invoked++;
                await done();
            })
            .onHalt(async () => {});

        await queue.start({ to: "a", data: null });
        await wait();
        queue.send({ to: "a", data: null });
        await wait();

        return invoked === 2 && queue.isActive && queue.tasks.length === 0;
    }, CTGTestPredicates.isTrue())
    .assert("default queue does not wake on send after going idle", async () => {
        let invoked = 0;
        const queue = HiveQueue.init()
            .worker("a", async ({ done }) => {
                invoked++;
                await done();
            })
            .onHalt(async () => {});

        await queue.start({ to: "a", data: null });
        await wait();
        queue.send({ to: "a", data: null });
        await wait();

        return invoked === 1 && queue.isActive && queue.tasks.length === 1;
    }, CTGTestPredicates.isTrue())
    .assert("dispatch never runs on the sender's stack", async () => {
        const log: string[] = [];

        await HiveQueue.init({ concurrent: true })
            .worker("a", async ({ send, done }) => {
                await send("b", null);
                log.push("a-after-send");
                await done();
            })
            .worker("b", async ({ halt }) => {
                log.push("b");
                await halt(true);
            })
            .onHalt(async () => {})
            .start({ to: "a", data: null });

        await wait();
        return log.join(",");
    }, CTGTestPredicates.equals("a-after-send,b"))
    .assert("in-flight tasks are bounded by the concurrency limit", async () => {
        const gates: ReturnType<typeof gate>[] = [];
        let started = 0;
        const queue = HiveQueue.init({ isActive: true, concurrent: true, concurrency: 2 })
            .worker("slow", async ({ done }) => {
                started++;
                const g = gate();
                gates.push(g);
                await g.opened;
                await done();
            })
            .onHalt(async () => {});

        queue.send({ to: "slow", data: null });
        queue.send({ to: "slow", data: null });
        queue.send({ to: "slow", data: null });

        await wait();
        const beforeRelease = started;
        gates[0].release();
        await wait();
        const afterRelease = started;

        return beforeRelease === 2 && afterRelease === 3 && queue.inFlight === 2;
    }, CTGTestPredicates.isTrue())
    .assert("concurrent dispatch preserves FIFO order", async () => {
        const log: string[] = [];
        const queue = HiveQueue.init({ isActive: true, concurrent: true, concurrency: 2 })
            .onHalt(async () => {});

        for (const id of ["a", "b", "c"]) {
            queue.worker(id, async ({ done }) => {
                log.push(id);
                await done();
            });
        }

        queue.send({ to: "a", data: null });
        queue.send({ to: "b", data: null });
        queue.send({ to: "c", data: null });

        await wait();
        return log.join(",");
    }, CTGTestPredicates.equals("a,b,c"))
    .assert("large concurrent chain does not overflow call stack", async () => {
        const originalSetTimeout = globalThis.setTimeout;
        let halted: unknown;

        globalThis.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
            void timeout;
            Promise.resolve().then(() => {
                if (typeof handler === "function") {
                    handler(...args);
                }
            });

            return 0 as unknown as ReturnType<typeof setTimeout>;
        }) as typeof setTimeout;

        try {
            await HiveQueue.init({ concurrent: true })
                .worker("chain", async ({ task, send, done, halt }) => {
                    if (task.data < LARGE_CHAIN_TOTAL) {
                        await send("chain", task.data + 1);
                        await done();
                        return;
                    }

                    await halt(task.data);
                })
                .onHalt(async (value) => {
                    halted = value;
                })
                .start({
                    to: "chain",
                    data: 0
                });

            while (halted === undefined) {
                await wait(0);
            }
        } finally {
            globalThis.setTimeout = originalSetTimeout;
        }

        return halted;
    }, CTGTestPredicates.equals(LARGE_CHAIN_TOTAL))
    .assert("start resolves before the first worker completes", async () => {
        const g = gate();
        let completed = false;
        const queue = HiveQueue.init({ concurrent: true })
            .worker("slow", async ({ done }) => {
                await g.opened;
                completed = true;
                await done();
            })
            .onHalt(async () => {});

        await queue.start({ to: "slow", data: null });
        const resolvedBeforeCompletion = !completed;
        g.release();
        await wait();

        return resolvedBeforeCompletion && completed;
    }, CTGTestPredicates.isTrue())
    .assert("start on an active concurrent queue is a no-op", async () => {
        const g = gate();
        let started = 0;
        const queue = HiveQueue.init({ concurrent: true })
            .worker("slow", async ({ done }) => {
                started++;
                await g.opened;
                await done();
            })
            .onHalt(async () => {});

        await queue.start({ to: "slow", data: null });
        await queue.start({ to: "slow", data: null });
        await wait();
        const startedOnce = started === 1 && queue.tasks.length === 0;
        g.release();
        await wait();

        return startedOnce;
    }, CTGTestPredicates.isTrue())
    .assert("start to unregistered worker halts concurrent queue", async () => {
        let halted: unknown;
        const queue = HiveQueue.init({ concurrent: true })
            .onHalt(async (value) => {
                halted = value;
            });

        await queue.start({ to: "missing", data: null });

        return isHiveQueueError(halted, HiveQueueError.Code.UNKNOWN_RECEIVER) && !queue.isActive;
    }, CTGTestPredicates.isTrue())
    .assert("active concurrent queue dispatches direct send without start", async () => {
        let seen: unknown;
        const queue = HiveQueue.init({ isActive: true, concurrent: true })
            .worker("a", async ({ task, done }) => {
                seen = task.data;
                await done();
            })
            .onHalt(async () => {});

        queue.send({ to: "a", data: "direct" });
        await wait();

        return seen;
    }, CTGTestPredicates.equals("direct"))

    /* Completion */

    .assert("stalled worker holds one slot while others continue", async () => {
        let okInvoked = 0;
        let halted = false;
        const queue = HiveQueue.init({ isActive: true, concurrent: true, concurrency: 2 })
            .worker("stall", async () => {})
            .worker("ok", async ({ done }) => {
                okInvoked++;
                await done();
            })
            .onHalt(async () => {
                halted = true;
            });

        queue.send({ to: "stall", data: null });
        queue.send({ to: "ok", data: null });
        queue.send({ to: "ok", data: null });
        await wait();

        return okInvoked === 2 && !halted && queue.inFlight === 1;
    }, CTGTestPredicates.isTrue())
    .assert("all slots stalled leaves remaining tasks pending", async () => {
        let okInvoked = 0;
        let halted = false;
        const queue = HiveQueue.init({ isActive: true, concurrent: true, concurrency: 2 })
            .worker("stall", async () => {})
            .worker("ok", async ({ done }) => {
                okInvoked++;
                await done();
            })
            .onHalt(async () => {
                halted = true;
            });

        queue.send({ to: "stall", data: null });
        queue.send({ to: "stall", data: null });
        queue.send({ to: "ok", data: null });
        await wait();

        return okInvoked === 0 && !halted && queue.isActive && queue.tasks.length === 1;
    }, CTGTestPredicates.isTrue())
    .assert("deferred done still gates the next dispatch", async () => {
        let bRan = false;
        const queue = HiveQueue.init({ isActive: true, concurrent: true })
            .worker("a", async ({ done }) => {
                setTimeout(() => {
                    void done();
                }, 30);
            })
            .worker("b", async ({ done }) => {
                bRan = true;
                await done();
            })
            .onHalt(async () => {});

        queue.send({ to: "a", data: null });
        queue.send({ to: "b", data: null });
        await wait(10);
        const notYet = !bRan;
        await wait(40);

        return notYet && bRan;
    }, CTGTestPredicates.isTrue())
    .assert("done twice halts concurrent queue with DONE_AFTER_DONE", async () => {
        let halted: unknown;

        await HiveQueue.init({ concurrent: true })
            .worker("a", async ({ done }) => {
                await done();
                await done();
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({ to: "a", data: null });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.DONE_AFTER_DONE);
    }, CTGTestPredicates.isTrue())

    /* Environment */

    .assert("setEnv updater is atomic across concurrent workers", async () => {
        const queue = HiveQueue.init<{ count: number }>({
            isActive: true,
            concurrent: true,
            concurrency: 2,
            env: { count: 0 }
        })
            .worker("inc", async ({ setEnv, done }) => {
                await wait(5);
                setEnv((env) => ({ count: env.count + 1 }));
                await done();
            })
            .onHalt(async () => {});

        queue.send({ to: "inc", data: null });
        queue.send({ to: "inc", data: null });
        await wait(30);

        return queue.env.count;
    }, CTGTestPredicates.equals(2))
    .assert("setEnv cannot install function env on concurrent queue", async () => {
        let halted: unknown;

        await HiveQueue.init({ concurrent: true })
            .worker("a", async ({ setEnv }) => {
                setEnv(() => (() => null) as never);
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({ to: "a", data: null });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.INVALID_ENV);
    }, CTGTestPredicates.isTrue())

    /* Halt */

    .assert("orphaned done after halt does not re-halt or dispatch", async () => {
        const g = gate();
        const haltValues: unknown[] = [];
        let neverRan = false;
        const queue = HiveQueue.init({ isActive: true, concurrent: true, concurrency: 2 })
            .worker("slow", async ({ done }) => {
                await g.opened;
                await done();
            })
            .worker("halter", async ({ halt }) => {
                await halt(1);
            })
            .worker("never", async ({ done }) => {
                neverRan = true;
                await done();
            })
            .onHalt(async (value) => {
                haltValues.push(value);
            });

        queue.send({ to: "slow", data: null });
        queue.send({ to: "halter", data: null });
        queue.send({ to: "never", data: null });
        await wait();
        g.release();
        await wait();

        return haltValues.length === 1 && haltValues[0] === 1 && !neverRan && queue.tasks.length === 1 && !queue.isActive;
    }, CTGTestPredicates.isTrue())
    .assert("orphaned send after halt enqueues without dispatch", async () => {
        const g = gate();
        let cRan = false;
        const queue = HiveQueue.init({ isActive: true, concurrent: true, concurrency: 2 })
            .worker("slow", async ({ send, done }) => {
                await g.opened;
                await send("c", 1);
                await done();
            })
            .worker("halter", async ({ halt }) => {
                await halt(1);
            })
            .worker("c", async ({ done }) => {
                cRan = true;
                await done();
            })
            .onHalt(async () => {});

        queue.send({ to: "slow", data: null });
        queue.send({ to: "halter", data: null });
        await wait();
        g.release();
        await wait();

        return !cRan && queue.tasks.length === 1 && queue.tasks[0].to === "c";
    }, CTGTestPredicates.isTrue())
    .assert("restart resets in-flight count while orphan still runs", async () => {
        const orphan = gate();
        const fresh = gate();
        let started = 0;
        const queue = HiveQueue.init({ isActive: true, concurrent: true, concurrency: 2 })
            .worker("orphan", async ({ done }) => {
                started++;
                await orphan.opened;
                await done();
            })
            .worker("fresh", async ({ done }) => {
                started++;
                await fresh.opened;
                await done();
            })
            .worker("halter", async ({ halt }) => {
                await halt(1);
            })
            .onHalt(async () => {});

        queue.send({ to: "orphan", data: null });
        queue.send({ to: "halter", data: null });
        await wait();

        await queue.start({ to: "fresh", data: null });
        queue.send({ to: "fresh", data: null });
        await wait();
        const bothDispatched = started === 3 && queue.inFlight === 2;

        orphan.release();
        fresh.release();
        await wait();

        return bothDispatched;
    }, CTGTestPredicates.isTrue())
    .assert("orphan completion cannot drive in-flight count negative", async () => {
        const orphan = gate();
        const fresh = gate();
        const after = gate();
        let afterStarted = 0;
        const queue = HiveQueue.init({ isActive: true, concurrent: true, concurrency: 2 })
            .worker("orphan", async ({ done }) => {
                await orphan.opened;
                await done();
            })
            .worker("fresh", async ({ done }) => {
                await fresh.opened;
                await done();
            })
            .worker("after", async ({ done }) => {
                afterStarted++;
                await after.opened;
                await done();
            })
            .worker("halter", async ({ halt }) => {
                await halt(1);
            })
            .onHalt(async () => {});

        queue.send({ to: "orphan", data: null });
        queue.send({ to: "halter", data: null });
        await wait();

        await queue.start({ to: "fresh", data: null });
        queue.send({ to: "fresh", data: null });
        await wait();

        // Three completions against a count of two: the extra one must clamp at zero:
        orphan.release();
        fresh.release();
        await wait();
        const clamped = queue.inFlight === 0;

        queue.send({ to: "after", data: null });
        queue.send({ to: "after", data: null });
        queue.send({ to: "after", data: null });
        await wait();
        const bounded = afterStarted === 2;

        after.release();
        await wait();

        return clamped && bounded;
    }, CTGTestPredicates.isTrue())
    .assert("orphaned halt after halt does not invoke handler again", async () => {
        const g = gate();
        const haltValues: unknown[] = [];
        const queue = HiveQueue.init({ isActive: true, concurrent: true, concurrency: 2 })
            .worker("slow", async ({ halt }) => {
                await g.opened;
                await halt(2);
            })
            .worker("halter", async ({ halt }) => {
                await halt(1);
            })
            .onHalt(async (value) => {
                haltValues.push(value);
            });

        queue.send({ to: "slow", data: null });
        queue.send({ to: "halter", data: null });
        await wait();
        g.release();
        await wait();

        return haltValues.length === 1 && haltValues[0] === 1;
    }, CTGTestPredicates.isTrue());
