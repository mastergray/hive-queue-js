import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";
import { isHiveQueueError, wait } from "./helpers.ts";

export default CTGTest.init("idle and starvation")
    .assert("done with empty task list leaves queue active and does not halt", async () => {
        let halted = false;
        const queue = HiveQueue.init()
            .worker("a", async ({ done }) => {
                await done();
            })
            .onHalt(async () => {
                halted = true;
            });

        await queue.start({
            to: "a",
            data: null
        });

        await wait();
        return queue.isActive && !halted;
    }, CTGTestPredicates.isTrue())
    .assert("worker returning without done or halt stalls queue", async () => {
        let secondRan = false;
        const queue = HiveQueue.init()
            .worker("a", async ({ send }) => {
                await send("b", true);
            })
            .worker("b", async ({ halt }) => {
                secondRan = true;
                await halt(true);
            });

        await queue.start({
            to: "a",
            data: null
        });

        await wait();
        return queue.isActive && !secondRan && queue.tasks.length === 1;
    }, CTGTestPredicates.isTrue())
    .assert("inactive nextTask does not process pending tasks", async () => {
        let ran = false;
        const queue = HiveQueue.init()
            .worker("a", async ({ halt }) => {
                ran = true;
                await halt(true);
            })
            .send({
                to: "a",
                data: null
            });

        await queue.nextTask();
        return !ran && queue.tasks.length === 1;
    }, CTGTestPredicates.isTrue())
    .assert("manual drive processes pending task when active", async () => {
        let seen: unknown;
        const queue = HiveQueue.init({ isActive: true })
            .worker("a", async ({ task, halt }) => {
                seen = task.data;
                await halt(true);
            })
            .onHalt(async () => {})
            .send({
                to: "a",
                data: "manual"
            });

        await queue.nextTask();
        return seen;
    }, CTGTestPredicates.equals("manual"))
    .assert("preseeded task with missing worker halts on processing", async () => {
        let halted: unknown;

        await HiveQueue.init({
            isActive: true,
            tasks: [{
                from: "ghost",
                to: "ghost",
                data: null
            }],
            onHalt: async (value) => {
                halted = value;
            }
        }).nextTask();

        return isHiveQueueError(halted, HiveQueueError.Code.UNKNOWN_RECEIVER);
    }, CTGTestPredicates.isTrue());
