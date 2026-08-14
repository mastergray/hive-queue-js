import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";
import { isHiveQueueError } from "./helpers.ts";

export default CTGTest.init("start and basic processing")
    .assert("start invokes registered worker", async () => {
        let received: unknown;

        await HiveQueue.init()
            .worker("a", async ({ task, halt }) => {
                received = task.data;
                await halt(true);
            })
            .onHalt(async () => {})
            .start({
                to: "a",
                data: "x"
            });

        return received;
    }, CTGTestPredicates.equals("x"))
    .assert("start with unknown receiver halts and deactivates queue", async () => {
        let halted: unknown;

        const queue = HiveQueue.init()
            .onHalt(async (value) => {
                halted = value;
            });

        await queue.start({
            to: "missing",
            data: 1
        });

        return !queue.isActive && isHiveQueueError(halted, HiveQueueError.Code.UNKNOWN_RECEIVER);
    }, CTGTestPredicates.isTrue())
    .assert("start on active queue does nothing", async () => {
        const queue = HiveQueue.init({ isActive: true })
            .worker("a", async ({ halt }) => {
                await halt(true);
            });

        await queue.start({
            to: "a",
            data: 1
        });

        return queue.tasks.length;
    }, CTGTestPredicates.equals(0))
    .assert("inactive halt does not invoke handler", async () => {
        let calls = 0;

        await HiveQueue.init({
            onHalt: async () => {
                calls += 1;
            }
        }).halt(true);

        return calls;
    }, CTGTestPredicates.equals(0));
