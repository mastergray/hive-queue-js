import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";

export default CTGTest.init("error convergence")
    .assert("worker throw halts with thrown error", async () => {
        const thrown = new Error("worker failed");
        let halted: unknown;

        await HiveQueue.init()
            .worker("fail", async () => {
                throw thrown;
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "fail",
                data: null
            });

        return halted === thrown;
    }, CTGTestPredicates.isTrue())
    .assert("last halt handler wins", async () => {
        const calls: string[] = [];

        await HiveQueue.init()
            .worker("stop", async ({ halt }) => {
                await halt(true);
            })
            .onHalt(async () => {
                calls.push("first");
            })
            .onHalt(async () => {
                calls.push("second");
            })
            .start({
                to: "stop",
                data: null
            });

        return calls.join(",");
    }, CTGTestPredicates.equals("second"))
    .assert("external halt handler failure is wrapped", async () => {
        const thrown = new Error("halt failed");
        const queue = HiveQueue.init({ isActive: true })
            .onHalt(async () => {
                throw thrown;
            });

        try {
            await queue.halt(true);
            return false;
        } catch (err) {
            return HiveQueueError.is(err)
                && err.code === HiveQueueError.Code.HALT_HANDLER_FAILED
                && err.cause === thrown;
        }
    }, CTGTestPredicates.isTrue());
