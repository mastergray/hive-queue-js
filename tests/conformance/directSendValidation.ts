import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HIVE_QUEUE_CALLER } from "../../src/types/index.ts";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";
import { throwsHiveQueueError, wait } from "./helpers.ts";

export default CTGTest.init("direct send validation")
    .assert("unknown receiver is rejected", () => {
        return throwsHiveQueueError(() => {
            HiveQueue.init().send({
                to: "missing",
                data: 1
            });
        }, HiveQueueError.Code.UNKNOWN_RECEIVER);
    }, CTGTestPredicates.isTrue())
    .assert("unknown sender is rejected", () => {
        const queue = HiveQueue.init()
            .worker("a", async ({ halt }) => {
                await halt(true);
            });

        return throwsHiveQueueError(() => {
            queue.send({
                from: "missing",
                to: "a",
                data: 1
            });
        }, HiveQueueError.Code.UNKNOWN_SENDER);
    }, CTGTestPredicates.isTrue())
    .assert("omitted from uses caller sentinel", () => {
        const queue = HiveQueue.init()
            .worker("a", async ({ halt }) => {
                await halt(true);
            })
            .send({
                to: "a",
                data: 1
            });

        return queue.tasks[0]?.from === HIVE_QUEUE_CALLER;
    }, CTGTestPredicates.isTrue())
    .assert("registered sender can be supplied by caller", () => {
        const queue = HiveQueue.init()
            .worker("a", async ({ halt }) => {
                await halt(true);
            })
            .worker("b", async ({ halt }) => {
                await halt(true);
            })
            .send({
                from: "a",
                to: "b",
                data: 1
            });

        return queue.tasks[0]?.from === "a";
    }, CTGTestPredicates.isTrue())
    .assert("direct sends are processed FIFO", async () => {
        const seen: unknown[] = [];
        const queue = HiveQueue.init({ isActive: true })
            .worker("a", async ({ task, done }) => {
                seen.push(task.data);
                await done();
            });

        queue
            .send({
                to: "a",
                data: 1
            })
            .send({
                to: "a",
                data: 2
            });

        await queue.nextTask();
        await wait();

        return seen.join(",");
    }, CTGTestPredicates.equals("1,2"));
