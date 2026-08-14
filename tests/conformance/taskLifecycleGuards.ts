import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";
import { isHiveQueueError, wait } from "./helpers.ts";

export default CTGTest.init("task lifecycle guards")
    .assert("done twice halts with DONE_AFTER_DONE", async () => {
        let halted: unknown;

        await HiveQueue.init()
            .worker("a", async ({ done }) => {
                await done();
                await done();
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "a",
                data: null
            });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.DONE_AFTER_DONE);
    }, CTGTestPredicates.isTrue())
    .assert("done then halt halts with HALT_AFTER_DONE", async () => {
        let halted: unknown;

        await HiveQueue.init()
            .worker("a", async ({ done, halt }) => {
                await done();
                await halt(1);
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "a",
                data: null
            });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.HALT_AFTER_DONE);
    }, CTGTestPredicates.isTrue())
    .assert("done then setEnv halts with SET_ENV_AFTER_DONE", async () => {
        let halted: unknown;

        await HiveQueue.init<{ value: number }>({
            env: {
                value: 1
            }
        })
            .worker("a", async ({ done, setEnv }) => {
                await done();
                setEnv((env) => env);
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "a",
                data: null
            });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.SET_ENV_AFTER_DONE);
    }, CTGTestPredicates.isTrue())
    .assert("done then send halts with SEND_AFTER_DONE", async () => {
        let halted: unknown;

        await HiveQueue.init()
            .worker("a", async ({ done, send }) => {
                await done();
                await send("a", 1);
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "a",
                data: null
            });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.SEND_AFTER_DONE);
    }, CTGTestPredicates.isTrue())
    .assert("halt then done raises DONE_AFTER_DONE after normal halt", async () => {
        const values: unknown[] = [];
        let caught: unknown;

        await HiveQueue.init()
            .worker("a", async ({ halt, done }) => {
                await halt(1);
                try {
                    await done();
                } catch (err) {
                    caught = err;
                }
            })
            .onHalt(async (value) => {
                values.push(value);
            })
            .start({
                to: "a",
                data: null
            });

        return values.length === 1
            && values[0] === 1
            && isHiveQueueError(caught, HiveQueueError.Code.DONE_AFTER_DONE);
    }, CTGTestPredicates.isTrue());
