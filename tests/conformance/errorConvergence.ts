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
    }, CTGTestPredicates.isTrue())
    .assert("worker-context halt with failing handler raises wrapper into worker", async () => {
        const thrown = new Error("handler failed");
        let caught: unknown;

        await HiveQueue.init()
            .worker("stop", async ({ halt }) => {
                try {
                    await halt(1);
                } catch (err) {
                    caught = err;
                }
            })
            .onHalt(async () => {
                throw thrown;
            })
            .start({
                to: "stop",
                data: null
            });

        return HiveQueueError.is(caught)
            && caught.code === HiveQueueError.Code.HALT_HANDLER_FAILED
            && caught.cause === thrown;
    }, CTGTestPredicates.isTrue())
    .assert("worker throw with failing handler rejects start with wrapper", async () => {
        const workerError = new Error("worker failed");
        const handlerError = new Error("handler failed");

        try {
            await HiveQueue.init()
                .worker("fail", async () => {
                    throw workerError;
                })
                .onHalt(async () => {
                    throw handlerError;
                })
                .start({
                    to: "fail",
                    data: null
                });

            return false;
        } catch (err) {
            return HiveQueueError.is(err)
                && err.code === HiveQueueError.Code.HALT_HANDLER_FAILED
                && err.cause === handlerError;
        }
    }, CTGTestPredicates.isTrue());
