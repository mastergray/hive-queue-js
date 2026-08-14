import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";
import { throwsHiveQueueError } from "./helpers.ts";

export default CTGTest.init("registration")
    .assert("constructor accepts omitted config", () => {
        return new HiveQueue() instanceof HiveQueue;
    }, CTGTestPredicates.isTrue())
    .assert("worker binds and returns queue", () => {
        const queue = HiveQueue.init();
        return queue.worker("a", async ({ halt }) => {
            await halt(true);
        }) === queue;
    }, CTGTestPredicates.isTrue())
    .assert("duplicate worker id is rejected", () => {
        const queue = HiveQueue.init()
            .worker("a", async ({ halt }) => {
                await halt(true);
            });

        return throwsHiveQueueError(() => {
            queue.worker("a", async ({ halt }) => {
                await halt(true);
            });
        }, HiveQueueError.Code.WORKER_ALREADY_BOUND);
    }, CTGTestPredicates.isTrue());

