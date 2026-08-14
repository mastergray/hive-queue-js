import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";
import { isHiveQueueError, wait } from "./helpers.ts";

const LARGE_CHAIN_TOTAL = 10000;

export default CTGTest.init("delegation")
    .assert("worker send delegates to receiver", async () => {
        const seen: unknown[] = [];

        await HiveQueue.init()
            .worker("a", async ({ send, done }) => {
                await send("b", 99);
                await done();
            })
            .worker("b", async ({ task, halt }) => {
                seen.push(task.from, task.data);
                await halt(true);
            })
            .onHalt(async () => {})
            .start({
                to: "a",
                data: null
            });

        await wait();
        return seen.join(":");
    }, CTGTestPredicates.equals("a:99"))
    .assert("multiple delegated tasks preserve FIFO order", async () => {
        const seen: unknown[] = [];

        await HiveQueue.init()
            .worker("a", async ({ send, done }) => {
                await send("b", 1);
                await send("c", 2);
                await done();
            })
            .worker("b", async ({ task, done }) => {
                seen.push(task.data);
                await done();
            })
            .worker("c", async ({ task, halt }) => {
                seen.push(task.data);
                await halt(true);
            })
            .onHalt(async () => {})
            .start({
                to: "a",
                data: null
            });

        await wait(20);
        return seen.join(",");
    }, CTGTestPredicates.equals("1,2"))
    .assert("worker send to unknown receiver halts with queue error", async () => {
        let halted: unknown;

        await HiveQueue.init()
            .worker("a", async ({ send, done }) => {
                await send("missing", 1);
                await done();
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "a",
                data: null
            });

        return isHiveQueueError(halted, HiveQueueError.Code.UNKNOWN_RECEIVER);
    }, CTGTestPredicates.isTrue())
    .assert("large delegated done chain does not overflow call stack", async () => {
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
            await HiveQueue.init()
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
    }, CTGTestPredicates.equals(LARGE_CHAIN_TOTAL));
